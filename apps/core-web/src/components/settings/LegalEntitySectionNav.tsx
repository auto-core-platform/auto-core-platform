import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { cn } from '@/lib/utils'

import { getLegalEntityPath, LEGAL_ENTITY_SECTIONS, type LegalEntitySection } from './legal-entity-sections'

function scrollTabIntoView(element: HTMLAnchorElement | null) {
  element?.scrollIntoView?.({ block: 'nearest', inline: 'center' })
}

/** Section links of one legal entity; the active section is part of the URL. */
export function LegalEntitySectionNav({
  entityId,
  section,
}: {
  entityId: string
  section: LegalEntitySection
}) {
  const { t } = useTranslation('settings')
  return (
    <nav aria-label={t('legalEntities.detail.navAria')} className="-mx-1 overflow-x-auto px-1">
      <ul className="flex gap-1 border-b">
        {LEGAL_ENTITY_SECTIONS.map((item) => (
          <li key={item}>
            <Link
              to={getLegalEntityPath(entityId, item)}
              aria-current={item === section ? 'page' : undefined}
              ref={item === section ? scrollTabIntoView : undefined}
              className={cn(
                'inline-flex min-h-11 items-center whitespace-nowrap border-b-2 px-3 text-sm font-medium',
                item === section
                  ? 'border-primary text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {t(`legalEntities.detail.sections.${item}`)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}
