output "service_url" {
  description = "Validator URL and OIDC audience for core-api."
  value       = google_cloud_run_v2_service.validator.uri
}
