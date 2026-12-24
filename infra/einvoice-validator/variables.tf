variable "project_id" {
  description = "GCP project that owns the validator service."
  type        = string
}

variable "region" {
  description = "Cloud Run region."
  type        = string
  default     = "europe-west3"
}

variable "service_name" {
  description = "Cloud Run service name."
  type        = string
  default     = "einvoice-validator"
}

variable "container_image" {
  description = "Validator image built from apps/core-api/einvoice-validator."
  type        = string
}

variable "deployment_environment" {
  description = "staging, uat or production."
  type        = string

  validation {
    condition     = contains(["staging", "uat", "production"], var.deployment_environment)
    error_message = "deployment_environment must be staging, uat, or production."
  }
}

variable "core_api_service_account_email" {
  description = "Runtime identity of core-api (infra/runtime-accounts). The only permitted caller."
  type        = string

  validation {
    condition     = can(regex("^[^@]+@[^@]+\\.iam\\.gserviceaccount\\.com$", var.core_api_service_account_email))
    error_message = "core_api_service_account_email must be a dedicated service account."
  }
}

variable "min_instance_count" {
  description = "Warm instances. Production needs at least one: a cold validator misses the preflight deadline."
  type        = number
  default     = 1
}

variable "max_instance_count" {
  description = "Upper bound; each instance validates one document at a time."
  type        = number
  default     = 3
}
