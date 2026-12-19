output "core_api_service_account_email" {
  description = "Value for the cloudbuild substitution _CORE_API_RUNTIME_SA."
  value       = google_service_account.core_api.email
}

output "pdf_worker_service_account_email" {
  description = "Value for the cloudbuild substitution _PDF_WORKER_RUNTIME_SA (empty without a worker)."
  value       = local.has_worker ? google_service_account.pdf_worker[0].email : ""
}
