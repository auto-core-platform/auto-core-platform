# AUT-2749: dedicated, least-privilege runtime service accounts for core-api and the PDF worker.
# Standalone root: the live release (auto-core-platform-vande) deploys through Cloud Build and its
# Cloud Run services are not Terraform-managed, so this root only manages accounts and IAM.
# Apply before setting the cloudbuild substitutions _CORE_API_RUNTIME_SA / _PDF_WORKER_RUNTIME_SA.
# Cloud SQL Client is intentionally absent: the database is Neon (URL secrets), not Cloud SQL.

locals {
  has_worker = var.pdf_worker_account_id != ""
  tasks_on   = var.cloud_tasks_invoker_service_account != ""

  core_api_secrets = toset(concat(
    [var.database_secret_name, var.database_pooled_secret_name],
    var.core_api_secret_names,
  ))
  pdf_worker_secrets = local.has_worker ? toset(concat(
    [var.database_secret_name, var.database_pooled_secret_name],
    var.pdf_worker_secret_names,
  )) : toset([])

  # Account resource -> email, for the shared grants below.
  accounts = merge(
    { core_api = google_service_account.core_api.email },
    local.has_worker ? { pdf_worker = google_service_account.pdf_worker[0].email } : {},
  )
}

resource "google_service_account" "core_api" {
  project      = var.project_id
  account_id   = var.core_api_account_id
  display_name = "Cloud Run runtime for core-api (AUT-2749)"
}

resource "google_service_account" "pdf_worker" {
  count = local.has_worker ? 1 : 0

  project      = var.project_id
  account_id   = var.pdf_worker_account_id
  display_name = "Cloud Run runtime for the PDF worker (AUT-2749)"
}

resource "google_secret_manager_secret_iam_member" "core_api" {
  for_each = local.core_api_secrets

  project   = var.project_id
  secret_id = each.value
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.core_api.email}"
}

resource "google_secret_manager_secret_iam_member" "pdf_worker" {
  for_each = local.pdf_worker_secrets

  project   = var.project_id
  secret_id = each.value
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.pdf_worker[0].email}"
}

resource "google_project_iam_member" "log_writer" {
  for_each = local.accounts

  project = var.project_id
  role    = "roles/logging.logWriter"
  member  = "serviceAccount:${each.value}"
}

resource "google_project_iam_member" "metric_writer" {
  for_each = local.accounts

  project = var.project_id
  role    = "roles/monitoring.metricWriter"
  member  = "serviceAccount:${each.value}"
}

# V4 signed URLs (PDF links, direct import upload, mechanic media) use IAM signBlob as the account itself.
resource "google_service_account_iam_member" "self_sign_blob" {
  for_each = local.accounts

  service_account_id = "projects/${var.project_id}/serviceAccounts/${each.value}"
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = "serviceAccount:${each.value}"
}

resource "google_service_account_iam_member" "deployer" {
  for_each = {
    for pair in setproduct(keys(local.accounts), var.deployer_members) :
    "${pair[0]}/${pair[1]}" => { account = local.accounts[pair[0]], member = pair[1] }
  }

  service_account_id = "projects/${var.project_id}/serviceAccounts/${each.value.account}"
  role               = "roles/iam.serviceAccountUser"
  member             = each.value.member
}

# Cloud Tasks: core-api enqueues PDF tasks carrying an OIDC token of the invoker account.
resource "google_project_iam_member" "core_api_tasks_enqueuer" {
  count = local.tasks_on ? 1 : 0

  project = var.project_id
  role    = "roles/cloudtasks.enqueuer"
  member  = "serviceAccount:${google_service_account.core_api.email}"
}

resource "google_service_account_iam_member" "core_api_acts_as_tasks_invoker" {
  count = local.tasks_on ? 1 : 0

  service_account_id = "projects/${var.project_id}/serviceAccounts/${var.cloud_tasks_invoker_service_account}"
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.core_api.email}"
}

# Object access only on the buckets the service really uses.
resource "google_storage_bucket_iam_member" "core_api" {
  for_each = toset(var.core_api_storage_bucket_names)

  bucket = each.value
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_service_account.core_api.email}"
}

resource "google_storage_bucket_iam_member" "pdf_worker" {
  for_each = local.has_worker ? toset(var.pdf_worker_storage_bucket_names) : toset([])

  bucket = each.value
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_service_account.pdf_worker[0].email}"
}

# Firebase Admin from core-api: custom claims, revoke tokens, user lookup/create, sign-in links.
resource "google_project_iam_member" "core_api_firebase_auth" {
  project = var.firebase_project_id
  role    = "roles/firebaseauth.admin"
  member  = "serviceAccount:${google_service_account.core_api.email}"
}

resource "google_project_iam_member" "core_api_firebase_messaging" {
  count = var.push_enabled ? 1 : 0

  project = var.firebase_project_id
  role    = "roles/firebasecloudmessaging.admin"
  member  = "serviceAccount:${google_service_account.core_api.email}"
}

# Vertex AI letterhead extraction runs in core-api and in the worker.
resource "google_project_iam_member" "vertex_user" {
  for_each = var.vertex_extraction_enabled ? local.accounts : {}

  project = var.project_id
  role    = "roles/aiplatform.user"
  member  = "serviceAccount:${each.value}"
}
