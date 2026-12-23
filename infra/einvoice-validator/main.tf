# AUT-4290: private KoSIT validator for the e-invoice preflight (ADR-0054).
# Standalone root: it owns its own service and identity and grants core-api as the only invoker.
# Internal ingress requires core-api to send its egress through the VPC; see the service README.

resource "google_service_account" "validator" {
  project      = var.project_id
  account_id   = var.service_name
  display_name = "Cloud Run runtime for the e-invoice validator (AUT-4290)"
  # No project or secret roles: the validator reads nothing and calls nothing.
}

resource "google_cloud_run_v2_service" "validator" {
  project  = var.project_id
  name     = var.service_name
  location = var.region
  ingress  = "INGRESS_TRAFFIC_INTERNAL_ONLY"

  template {
    service_account                  = google_service_account.validator.email
    max_instance_request_concurrency = 1
    timeout                          = "10s"

    scaling {
      min_instance_count = var.min_instance_count
      max_instance_count = var.max_instance_count
    }

    containers {
      image = var.container_image

      env {
        name  = "VALIDATION_TIMEOUT_MS"
        value = "2500"
      }

      # /health answers only after the pinned bundles passed their probes.
      startup_probe {
        http_get {
          path = "/health"
          port = 8080
        }
        period_seconds    = 5
        timeout_seconds   = 3
        failure_threshold = 24
      }

      resources {
        limits = {
          cpu    = "1"
          memory = "1Gi"
        }
        startup_cpu_boost = true
      }
    }
  }

  lifecycle {
    precondition {
      condition     = var.deployment_environment != "production" || var.min_instance_count >= 1
      error_message = "Production needs at least one warm validator instance."
    }
  }
}

# The only invoker. No allUsers or project-wide grant: Cloud Run IAM rejects every other caller
# and any token whose audience is not this service.
resource "google_cloud_run_v2_service_iam_binding" "invoker" {
  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_service.validator.name
  role     = "roles/run.invoker"
  members  = ["serviceAccount:${var.core_api_service_account_email}"]
}
