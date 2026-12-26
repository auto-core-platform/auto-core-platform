# AUT-4264: actionable alerts for failed saves, queue delays, delayed PDFs, backup failure and mail failure.
# Apply per resource with -target into the project that runs the services (see
# docs/internal/05-Runbooks/recovery-rehearsal.md); nothing here is applied by Cloud Build.

variable "ops_alert_notification_channel_ids" {
  description = "Cloud Monitoring notification channel IDs for the AUT-4264 operations alerts. Empty means the incidents notify nobody."
  type        = list(string)
  default     = []
}

variable "pdf_worker_service_name" {
  description = "Cloud Run service name of the PDF worker."
  type        = string
  default     = "core-api-pdf-worker"
}

variable "queue_delay_alert_ms" {
  description = "95th percentile Cloud Tasks dispatch delay that counts as late."
  type        = number
  default     = 120000
}

locals {
  # RE2 patterns on the log text. apps/core-api/src/common/logging/operational-signals.spec.ts
  # matches them against the lines the code really writes.
  operations_log_patterns = {
    failed_save  = "\"type\":\"http_request\",.*\"method\":\"(POST|PUT|PATCH|DELETE)\",.*\"statusCode\":5[0-9][0-9]"
    pdf_failure  = "Failed to enqueue .+ PDF task"
    mail_failure = "\"type\":\"mail_delivery_failed\""
  }

  operations_log_alerts = {
    failed_save = {
      title   = "Core API save failed (5xx)"
      service = var.service_name
      action  = "A write returned a server error. Search Cloud Logging for the requestId, check the matching http_error line, then ask the workshop to repeat the save."
    }
    pdf_failure = {
      title   = "Core API could not queue a PDF"
      service = var.service_name
      action  = "The document has no PDF. Check Cloud Tasks queue pdf-queue and the invoker account, then regenerate the PDF from the document."
    }
    mail_failure = {
      title   = "Mail delivery failed for good"
      service = var.service_name
      action  = "Read the code and id. Outbox rows can be replayed (docs/internal/05-Runbooks/notification-email-sender.md); e-invoice dispatches are resent from the invoice."
    }
  }

  operations_queues = {
    pdf-queue          = "PDFs are late. Check core-api-pdf-worker errors and instance limit."
    notification-queue = "Mail and push are late. Check core-api errors on the notification worker route."
  }
}

resource "google_logging_metric" "operations" {
  for_each = local.operations_log_patterns

  name   = "acp_ops_${each.key}"
  filter = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${local.operations_log_alerts[each.key].service}\" AND textPayload=~${jsonencode(each.value)}"

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"
  }
}

resource "google_monitoring_alert_policy" "operations_log" {
  for_each = local.operations_log_alerts

  display_name = each.value.title
  combiner     = "OR"

  conditions {
    display_name = each.value.title

    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.operations[each.key].name}\" AND resource.type=\"cloud_run_revision\""
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 0

      aggregations {
        alignment_period     = "300s"
        per_series_aligner   = "ALIGN_DELTA"
        cross_series_reducer = "REDUCE_SUM"
      }
    }
  }

  notification_channels = var.ops_alert_notification_channel_ids

  documentation {
    content   = each.value.action
    mime_type = "text/markdown"
  }

  alert_strategy {
    auto_close = "604800s"
  }
}

resource "google_monitoring_alert_policy" "queue_delay" {
  for_each = local.operations_queues

  display_name = "Cloud Tasks delay: ${each.key}"
  combiner     = "OR"

  conditions {
    display_name = "95th percentile dispatch delay too high"

    condition_threshold {
      filter          = "metric.type=\"cloudtasks.googleapis.com/queue/task_attempt_delays\" AND resource.type=\"cloud_tasks_queue\" AND resource.labels.queue_id=\"${each.key}\""
      duration        = "300s"
      comparison      = "COMPARISON_GT"
      threshold_value = var.queue_delay_alert_ms

      aggregations {
        alignment_period   = "300s"
        per_series_aligner = "ALIGN_PERCENTILE_95"
      }
    }
  }

  notification_channels = var.ops_alert_notification_channel_ids

  documentation {
    content   = each.value
    mime_type = "text/markdown"
  }
}

resource "google_monitoring_alert_policy" "pdf_worker_errors" {
  display_name = "PDF worker answers 5xx"
  combiner     = "OR"

  conditions {
    display_name = "PDF render requests fail"

    condition_threshold {
      filter          = "metric.type=\"run.googleapis.com/request_count\" AND resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.pdf_worker_service_name}\" AND metric.labels.response_code_class=\"5xx\""
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 0

      aggregations {
        alignment_period     = "300s"
        per_series_aligner   = "ALIGN_DELTA"
        cross_series_reducer = "REDUCE_SUM"
      }
    }
  }

  notification_channels = var.ops_alert_notification_channel_ids

  documentation {
    content   = "PDFs are delayed or missing. Check the PDF worker log for the render error."
    mime_type = "text/markdown"
  }
}

# Written by tools/tenant-restore/check-backup.mjs with `gcloud logging write`.
resource "google_logging_metric" "backup_check" {
  name   = "acp_ops_backup_check"
  filter = "logName:\"logs/acp-backup-check\" AND jsonPayload.type=\"backup_check\""

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"

    labels {
      key        = "status"
      value_type = "STRING"
    }
  }

  label_extractors = {
    status = "EXTRACT(jsonPayload.status)"
  }
}

resource "google_monitoring_alert_policy" "backup_failed" {
  display_name = "Backup check failed or missing"
  combiner     = "OR"

  conditions {
    display_name = "A backup check reported failed"

    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.backup_check.name}\" AND resource.type=\"global\" AND metric.labels.status=\"failed\""
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 0

      aggregations {
        alignment_period   = "300s"
        per_series_aligner = "ALIGN_DELTA"
      }
    }
  }

  conditions {
    display_name = "No successful backup check for 23 hours"

    condition_absent {
      filter   = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.backup_check.name}\" AND resource.type=\"global\" AND metric.labels.status=\"ok\""
      duration = "82800s"

      aggregations {
        alignment_period   = "3600s"
        per_series_aligner = "ALIGN_DELTA"
      }
    }
  }

  notification_channels = var.ops_alert_notification_channel_ids

  documentation {
    content   = "Do not rely on restore until a check passes. Check Neon point-in-time history and rerun tools/tenant-restore/check-backup.mjs on a fresh branch."
    mime_type = "text/markdown"
  }
}
