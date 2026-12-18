# AUT-2749: dedicated runtime service accounts with least privilege. Without them Cloud Run
# falls back to the default Compute service account (often with the broad Editor role).
#
# Apply this BEFORE the Cloud Build deploy that passes --service-account, and grant the
# deploying identity roles/iam.serviceAccountUser on each account below.
# Cloud SQL Client is intentionally absent: the database is Neon (URL secrets), not Cloud SQL.

locals {
  core_api_secret_names = distinct(concat(
    values(local.secret_environment_variables),
    var.core_api_extra_secret_names,
  ))
}

resource "google_service_account" "core_api" {
  project      = var.project_id
  account_id   = "${var.service_name}-runtime"
  display_name = "Cloud Run runtime for ${var.service_name} (AUT-2749)"
}

resource "google_service_account" "pdf_worker" {
  count = var.cloud_tasks_enabled ? 1 : 0

  project      = var.project_id
  account_id   = "core-api-pdf-worker"
  display_name = "Cloud Run runtime for the PDF worker (AUT-2749)"
}

resource "google_secret_manager_secret_iam_member" "core_api" {
  for_each = toset(local.core_api_secret_names)

  project   = var.project_id
  secret_id = each.value
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.core_api.email}"
}

resource "google_secret_manager_secret_iam_member" "pdf_worker" {
  for_each = var.cloud_tasks_enabled ? toset(var.pdf_worker_secret_names) : toset([])

  project   = var.project_id
  secret_id = each.value
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.pdf_worker[0].email}"
}

resource "google_project_iam_member" "core_api_log_writer" {
  project = var.project_id
  role    = "roles/logging.logWriter"
  member  = "serviceAccount:${google_service_account.core_api.email}"
}

resource "google_project_iam_member" "core_api_metric_writer" {
  project = var.project_id
  role    = "roles/monitoring.metricWriter"
  member  = "serviceAccount:${google_service_account.core_api.email}"
}

resource "google_project_iam_member" "pdf_worker_log_writer" {
  count = var.cloud_tasks_enabled ? 1 : 0

  project = var.project_id
  role    = "roles/logging.logWriter"
  member  = "serviceAccount:${google_service_account.pdf_worker[0].email}"
}

resource "google_project_iam_member" "pdf_worker_metric_writer" {
  count = var.cloud_tasks_enabled ? 1 : 0

  project = var.project_id
  role    = "roles/monitoring.metricWriter"
  member  = "serviceAccount:${google_service_account.pdf_worker[0].email}"
}

# The API enqueues PDF tasks and attaches an OIDC token of the Cloud Tasks invoker SA.
resource "google_project_iam_member" "core_api_tasks_enqueuer" {
  count = var.cloud_tasks_enabled ? 1 : 0

  project = var.project_id
  role    = "roles/cloudtasks.enqueuer"
  member  = "serviceAccount:${google_service_account.core_api.email}"
}

resource "google_service_account_iam_member" "core_api_acts_as_tasks_invoker" {
  count = var.cloud_tasks_enabled ? 1 : 0

  service_account_id = "projects/${var.project_id}/serviceAccounts/${var.cloud_tasks_invoker_service_account}"
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.core_api.email}"
}

# Object access only on the buckets the service really uses (no project-wide storage role).
resource "google_storage_bucket_iam_member" "core_api" {
  for_each = toset(var.core_api_storage_bucket_names)

  bucket = each.value
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_service_account.core_api.email}"
}

resource "google_storage_bucket_iam_member" "pdf_worker" {
  for_each = var.cloud_tasks_enabled ? toset(var.pdf_worker_storage_bucket_names) : toset([])

  bucket = each.value
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_service_account.pdf_worker[0].email}"
}
