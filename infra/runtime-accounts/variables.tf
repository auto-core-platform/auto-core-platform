variable "project_id" {
  description = "GCP project of the Cloud Run services (cloudbuild _BACKEND_PROJECT: auto-core-platform-vande for the live release, auto-core-platform for staging)."
  type        = string
}

variable "firebase_project_id" {
  description = "Firebase project whose Admin APIs core-api calls (FIREBASE_PROJECT_ID)."
  type        = string
}

variable "core_api_account_id" {
  description = "Account id of the core-api runtime account (core-api-runtime live, core-api-staging-runtime staging)."
  type        = string
}

variable "pdf_worker_account_id" {
  description = "Account id of the PDF worker runtime account; empty when the project has no PDF worker (staging)."
  type        = string
  default     = ""
}

variable "database_secret_name" {
  description = "GSM secret with the direct database URL (cloudbuild _DATABASE_SECRET)."
  type        = string
}

variable "database_pooled_secret_name" {
  description = "GSM secret with the pooled database URL (cloudbuild _DATABASE_POOLED_SECRET)."
  type        = string
}

variable "core_api_secret_names" {
  description = "Further GSM secrets mounted on core-api by --set-secrets. tools/check-cloudbuild-env.test.mjs fails when a mounted secret is missing here."
  type        = list(string)
  default = [
    "acp-core-api-sentry-dsn",
    "INVOICE_PDF_BUCKET",
    "DOCUMENT_BRANDING_BUCKET",
    "WORKSHOP_MEDIA_BUCKET",
    "SECRET_ENCRYPTION_KEY",
    "CLOUD_TASKS_WORKER_SECRET",
    "CATALOG_HIT_HMAC_SECRET",
    "BANK_RECONCILIATION_IBAN_HMAC_SECRET",
    "REDIS_URL",
    "OPENROUTER_API_KEY",
    "API_KEY_PEPPER",
    "scope-context-hmac-secret",
  ]
}

variable "pdf_worker_secret_names" {
  description = "Further GSM secrets mounted on the PDF worker by --set-secrets."
  type        = list(string)
  default = [
    "acp-core-api-sentry-dsn",
    "INVOICE_PDF_BUCKET",
    "DOCUMENT_BRANDING_BUCKET",
    "SECRET_ENCRYPTION_KEY",
    "CLOUD_TASKS_WORKER_SECRET",
    "CATALOG_HIT_HMAC_SECRET",
    "BANK_RECONCILIATION_IBAN_HMAC_SECRET",
    "OPENROUTER_API_KEY",
  ]
}

variable "core_api_storage_bucket_names" {
  description = "Real GCS bucket names (not the GSM secret names) core-api reads and writes: invoice PDFs, document branding, workshop media, import uploads."
  type        = list(string)

  validation {
    condition     = length(var.core_api_storage_bucket_names) > 0
    error_message = "core_api_storage_bucket_names must list at least one bucket."
  }
}

variable "pdf_worker_storage_bucket_names" {
  description = "Real GCS bucket names the PDF worker reads and writes: invoice PDFs and document branding."
  type        = list(string)
  default     = []

  validation {
    condition     = var.pdf_worker_account_id == "" || length(var.pdf_worker_storage_bucket_names) > 0
    error_message = "pdf_worker_storage_bucket_names must list at least one bucket when pdf_worker_account_id is set."
  }
}

variable "cloud_tasks_invoker_service_account" {
  description = "Service account used by Cloud Tasks OIDC requests; core-api needs actAs on it. Empty when Cloud Tasks is off."
  type        = string
  default     = ""
}

variable "push_enabled" {
  description = "Grant Firebase Cloud Messaging admin (core-api PUSH_ENABLED=true)."
  type        = bool
  default     = true
}

variable "vertex_extraction_enabled" {
  description = "Grant Vertex AI access (DOCUMENT_BRAND_EXTRACTION_PROVIDER=vertex)."
  type        = bool
  default     = false
}

variable "deployer_members" {
  description = "Identities that deploy with --service-account (the Cloud Build service account, as serviceAccount:<email>); they get roles/iam.serviceAccountUser on the runtime accounts."
  type        = list(string)
  default     = []
}
