import { Injectable } from '@nestjs/common';
import { WorkshopCheckInStatus, WorkshopMediaPurpose } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { MechanicCheckInResponseDto } from './dto/mechanic-check-in.dto.js';
import { MechanicMediaStorage } from './mechanic-media.storage.js';
import { MechanicSiteAccessService } from './mechanic-site-access.service.js';
import {
  assertOrderNotCancelled,
  assertTaskAccessible,
} from './mechanic-task-access.js';

type StoredMarker = {
  id: string;
  zone_id: string;
  type: string;
  note?: string;
  media_ids?: string[];
};

@Injectable()
export class MechanicCheckInService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteAccess: MechanicSiteAccessService,
    private readonly mediaStorage: MechanicMediaStorage,
  ) {}

  /**
   * Reachable only through an own task. The columns are selected one by one, so the signature,
   * the signer and the frozen snapshot (customer data) never leave the database.
   */
  async getCheckIn(
    mechanicId: string,
    taskId: string,
  ): Promise<MechanicCheckInResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const task = await this.prisma.workshopTask.findFirst({
      where: { id: taskId, tenant_id: tenantId },
      select: {
        id: true,
        mechanic_id: true,
        bay_id: true,
        workshop_order: {
          select: {
            id: true,
            mechanic_id: true,
            bay_id: true,
            site_id: true,
            status: true,
            aborted_at: true,
          },
        },
      },
    });
    assertTaskAccessible(
      task,
      taskId,
      mechanicId,
      await this.siteAccess.memberSiteIds(),
    );
    assertOrderNotCancelled(task.workshop_order, taskId);

    const checkIn = await this.prisma.workshopCheckIn.findFirst({
      where: {
        tenant_id: tenantId,
        workshop_order_id: task.workshop_order.id,
        status: WorkshopCheckInStatus.COMPLETED,
      },
      select: {
        id: true,
        warning_lights: true,
        key_count: true,
        odometer: true,
        damage_markers_json: true,
      },
    });
    if (!checkIn) {
      return { checkIn: null };
    }

    const markers = checkIn.damage_markers_json as StoredMarker[];
    const photoUrls = await this.photoUrls(
      tenantId,
      checkIn.id,
      markers.flatMap((marker) => marker.media_ids ?? []),
    );

    return {
      checkIn: {
        warningLights: checkIn.warning_lights,
        keyCount: checkIn.key_count,
        odometer: checkIn.odometer,
        damages: markers.map((marker) => ({
          id: marker.id,
          zoneId: marker.zone_id,
          type: marker.type,
          note: marker.note ?? '',
          photoUrls: (marker.media_ids ?? []).flatMap(
            (id) => photoUrls.get(id) ?? [],
          ),
        })),
      },
    };
  }

  /** Only photos of this check-in; the purpose filter keeps the signature out. */
  private async photoUrls(
    tenantId: string,
    checkInId: string,
    mediaIds: string[],
  ): Promise<Map<string, string>> {
    if (mediaIds.length === 0) {
      return new Map();
    }
    const rows = await this.prisma.workshopMedia.findMany({
      where: {
        tenant_id: tenantId,
        check_in_id: checkInId,
        purpose: WorkshopMediaPurpose.CHECK_IN,
        id: { in: mediaIds },
      },
      select: {
        id: true,
        mime_type: true,
        storage_bucket: true,
        storage_key: true,
      },
    });
    return new Map(
      await Promise.all(
        rows.map(
          async (row) =>
            [
              row.id,
              await this.mediaStorage.generateSignedReadUrl(
                row.storage_bucket,
                row.storage_key,
                row.mime_type,
              ),
            ] as const,
        ),
      ),
    );
  }
}
