# Contribution Summary — Sai Suhas Kurapati

- **Team:** Silver Star Blazers
- **Project:** FrostLink — Reliable Winter Relief Coordination (WeMakeDevs × AWS Winter Hacks)
- **Handle:** `@saisuhas`
- **Role:** AWS Cloud Infrastructure & DevOps

---

## Key Contributions

### 1. AWS Account Provisioning & IAM OIDC Federation
- Set up and provisioned the active AWS environment in **`ap-south-1` (Mumbai)** with UPI AutoPay billing protection.
- Configured the GitHub OIDC identity provider (`token.actions.githubusercontent.com`) and the least-privilege IAM deployment role (`frostlink-github-deploy`) scoped to `sujithputta02/frostlink_aws` — eliminating permanent AWS access keys.

### 2. Live AWS Deployment, Serverless Infrastructure & Cost Guardrails
- Executed and managed the live AWS deployment of the SAM stack (`infrastructure/template.yaml`) in `ap-south-1`, including:
  - **Amazon API Gateway (HTTP API)** with Cognito JWT authorization, throttling (`20 req/s` / `40` burst), and strict CORS configuration.
  - **AWS Lambda** (`frostlink-prod-api`, `python3.12`, `arm64`, `256 MB`, no provisioned concurrency).
  - **Amazon DynamoDB** (`frostlink-prod-table`, on-demand `PAY_PER_REQUEST`, encryption at rest, PITR enabled in `prod`, TTL on `expiresAt`).
  - **Amazon Cognito User Pool** (`frostlink-prod-users`) with restricted `WriteAttributes` and SRP authentication.
  - **Amazon CloudWatch Logs** with 14-day retention.
- Verified production stack deployment updates and post-deployment smoke tests (`200` health, `401` unauthenticated guard, `200` CORS preflight).

### 3. Verification & Operational Documentation
- Assisted with live endpoint smoke checks (`200` health, `401` unauthenticated guard, `200` CORS preflight) and GitHub Actions deployment monitoring.
- Maintained AWS cost protection practices (no EC2/RDS/NAT/EKS/ElastiCache) and contributed to the inventory, cleanup, and deployment documentation under `docs/aws/`.
