# Read by the Infrastructure workflow after an apply (`tofu output -json`), which needs no lock.

output "outside_contributor_approval" {
  description = "Which outside pull requests need approval before workflows run (set by the workflow; no provider resource)."
  value       = var.actions_policy.outside_contributor_approval
}

output "ai_gateway_budget" {
  description = "The AI Gateway whose daily budget policy the workflow checks, and the most it may be."
  value = {
    gateway = var.ai_gateway.id
    dollars = var.ai_gateway.daily_budget_dollars
  }
}
