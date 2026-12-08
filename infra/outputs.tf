# Read by the Infrastructure workflow after an apply (`tofu output -json`), which needs no lock.

output "ai_gateway_budget" {
  description = "The AI Gateway whose daily budget policy the workflow checks, and the most it may be."
  value = {
    gateway = var.ai_gateway.id
    dollars = var.ai_gateway.daily_budget_dollars
  }
}
