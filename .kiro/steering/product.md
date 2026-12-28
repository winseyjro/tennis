---
inclusion: always
---

# Tennis App Development Rules

## Spec-Driven Development
- Always reference SPEC.md for requirements, goals, and design decisions
- When implementing features, verify against functional requirements (FR1-FR4) in SPEC.md
- If a request conflicts with the spec, flag it and ask for clarification
- Keep architecture decisions aligned with the "Design Decisions" section

## TypeScript & CDK Standards
- Use TypeScript strict mode for all code (backend Lambda, CDK infrastructure)
- CDK constructs should follow AWS best practices (least privilege IAM, encryption at rest)
- Lambda handlers must have explicit types for events and return values
- Use CDK L2 constructs where available, L1 only when necessary

## Testing Requirements
- Unit tests required for all business logic (preference matching, API parsing)
- CDK infrastructure tests using assertions from aws-cdk-lib/assertions
- Run tests before creating commits or deploying
- Test coverage should include edge cases (empty preferences, API errors)

## AWS Deployment
- All AWS CLI and CDK commands must use `aws-vault exec tennis --` prefix
- Region: eu-west-2 (London) for all resources, except global services that AWS requires in us-east-1, such as the CloudFront web ACL and CloudFront's ACM certificates (e.g. for custom domains)
- Cost awareness: flag any changes that could increase monthly costs beyond £5
- Never deploy directly without building first

## Documentation
- Keep SPEC.md, ARCHITECTURE.md, and README.md in sync with code changes
- Document architectural decisions in separate MD files (like existing pattern)
- Code comments should explain "why", not "what"