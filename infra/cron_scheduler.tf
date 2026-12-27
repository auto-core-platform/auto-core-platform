# Cloud Scheduler HTTP cron for core-api (AUT-825). Every entry of
# CORE_API_CRON_JOB_NAMES needs exactly one key in local.cron_jobs; the
# cron-terraform-drift.spec.ts unit test fails CI on drift.
# Names derive from var.service_name so staging and production can share a project.
# Requires SCHEDULER_MODE=http, CRON_OIDC_AUDIENCE and CRON_INVOKER_SA_EMAIL on
# the core-api deploy (cloudbuild change needs Infra approval).

locals {
  cron_oidc_audience = google_cloud_run_v2_service.core_api.uri

  cron_jobs = {
    "autoscout24-dms-deactivation-retry"      = { schedule = var.cron_recovery_schedule }
    "autosign-evidence-purge"                 = { schedule = "41 3 * * *" }
    "autosign-signature-reconcile"            = { schedule = "7 * * * *", time_zone = "Europe/Vienna" }
    "autosign-signature-sync"                 = { schedule = "*/2 * * * *", time_zone = "Europe/Vienna" }
    "cash-movement-recovery"                  = { schedule = var.cron_recovery_schedule }
    "cash-register-duties"                    = { schedule = "17 * * * *" }
    "customer-consent-proof-purge"            = { schedule = "23 3 * * *" }
    "customer-note-retention-purge"           = { schedule = "29 3 * * *" }
    "document-branding-extraction-recovery"   = { schedule = var.cron_recovery_schedule }
    "document-branding-upload-recovery"       = { schedule = var.cron_recovery_schedule }
    "domain-event-consumer-recovery"          = { schedule = var.cron_recovery_schedule }
    "e-invoice-publication"                   = { schedule = var.cron_recovery_schedule }
    "german-register-export"                  = { schedule = var.cron_recovery_schedule }
    "hr-shift-close"                          = { schedule = "0 * * * *", time_zone = "Europe/Vienna" }
    "import-job-row-purge"                    = { schedule = "31 3 * * *" }
    "import-job-upload-purge"                 = { schedule = "47 3 * * *" }
    "import-job-worker-recovery"              = { schedule = var.cron_recovery_schedule }
    "inventory-price-ops-job"                 = { schedule = "0 * * * *" }
    "landing-demo-access-cleanup"             = { schedule = "0 3 * * *" }
    "mechanic-shift-close"                    = { schedule = "0 * * * *", time_zone = "Europe/Vienna" }
    "notification-outbox-body-purge"          = { schedule = "17 3 * * *" }
    "notification-outbox-recovery"            = { schedule = var.cron_recovery_schedule }
    "online-booking-request-expiry"           = { schedule = "*/5 * * * *" }
    "online-booking-request-retention"        = { schedule = "13 4 * * *" }
    "push-device-cleanup"                     = { schedule = "37 3 * * *" }
    "registration-intake-byte-purge"          = { schedule = var.cron_recovery_schedule }
    "registration-intake-expiry"              = { schedule = "0 * * * *" }
    "stock-transfer-reservation-expiry"       = { schedule = "0 * * * *" }
    "webhook-delivery-runner"                 = { schedule = var.cron_recovery_schedule }
    "workshop-check-in-orphan-upload-cleanup" = { schedule = var.cron_recovery_schedule }
    "workshop-command-session-purge"          = { schedule = "0 * * * *" }
  }
}

resource "google_service_account" "cron_invoker" {
  project      = var.project_id
  account_id   = "${var.service_name}-cron"
  display_name = "Cloud Scheduler invoker for core-api internal cron"
}

# Invoker SA may call only this core-api service.
resource "google_cloud_run_v2_service_iam_member" "cron_invoker" {
  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_service.core_api.name
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.cron_invoker.email}"
}

data "google_project" "current" {
  project_id = var.project_id
}

# The Cloud Scheduler service agent mints the OIDC tokens as the invoker SA.
resource "google_service_account_iam_member" "cron_scheduler_token_creator" {
  service_account_id = google_service_account.cron_invoker.name
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = "serviceAccount:service-${data.google_project.current.number}@gcp-sa-cloudscheduler.iam.gserviceaccount.com"
}

resource "google_cloud_scheduler_job" "cron" {
  for_each = local.cron_jobs

  project          = var.project_id
  region           = var.region
  name             = "${var.service_name}-cron-${each.key}"
  description      = "core-api internal cron ${each.key} (AUT-825)"
  schedule         = each.value.schedule
  time_zone        = lookup(each.value, "time_zone", "Etc/UTC")
  attempt_deadline = "180s"
  paused           = !var.cron_scheduler_enabled

  retry_config {
    retry_count          = 1
    min_backoff_duration = "10s"
    max_backoff_duration = "60s"
    max_doublings        = 2
  }

  http_target {
    http_method = "POST"
    uri         = "${local.cron_oidc_audience}/api/internal/cron/${each.key}"

    oidc_token {
      service_account_email = google_service_account.cron_invoker.email
      audience              = local.cron_oidc_audience
    }
  }

  depends_on = [
    google_cloud_run_v2_service_iam_member.cron_invoker,
    google_service_account_iam_member.cron_scheduler_token_creator,
  ]
}
