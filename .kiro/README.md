# Kiro Configuration for Tennis App

This directory contains Kiro IDE configuration for the tennis court notification project.

## Structure

```
.kiro/
├── steering/           # Context documents (auto-loaded by Kiro)
│   ├── deployment.md         # Deployment workflows
│   ├── aws-cdk-patterns.md   # CDK patterns
│   └── testing.md            # Testing guide
├── hooks/              # Automated workflows
│   ├── build-before-deploy.json
│   ├── aws-vault-reminder.json
│   └── test-after-code-change.json
└── skills/             # Reusable capabilities (none yet)
```

## Steering Files

Steering files provide context to Kiro about your project patterns:

### `deployment.md`
- AWS Vault usage (`aws-vault exec tennis`)
- Build & deploy workflow
- Testing commands (manual triggers, log checking)
- User management commands
- Common troubleshooting

### `aws-cdk-patterns.md`
- CDK patterns used in this project
- Lambda, SQS, DynamoDB, EventBridge examples
- Common CDK commands
- Debugging tips

### `testing.md`
- How to run tests
- Mocking AWS SDK v3
- Test patterns
- Sample test data

## Hooks

Hooks automatically run actions when events occur:

### `build-before-deploy`
**Trigger:** Before running bash commands  
**Action:** Reminds you to build Lambda code before `cdk deploy`

### `aws-vault-reminder`
**Trigger:** Before running bash commands  
**Action:** Ensures AWS commands use `aws-vault exec tennis --`

### `test-after-code-change`
**Trigger:** After saving Lambda source files  
**Action:** Suggests running tests

## Using Steering Docs

Steering docs are automatically loaded when:
1. You ask questions about deployment, CDK, or testing
2. Kiro detects relevant file patterns
3. You explicitly reference them with `#<name>`

Examples:
- "How do I deploy?" → Loads `deployment.md`
- "Show me CDK pattern for SQS" → Loads `aws-cdk-patterns.md`
- "How do I test this?" → Loads `testing.md`

## Managing Hooks

### View Active Hooks
Use the Kiro sidebar → "Agent Hooks" section

### Disable a Hook
Edit the hook JSON file and set `"enabled": false` (or delete the file)

### Add New Hook
Use Kiro command palette → "Create Agent Hook" or use `createHook` tool

## Tips

1. **Keep steering docs updated** as patterns evolve
2. **Add new steering docs** for emerging patterns (e.g., API Gateway when you build the web app)
3. **Hooks are optional** - disable if they get annoying
4. **Skills** (in `/skills/`) are for complex reusable workflows - add them as needed

## Future Enhancements

Consider adding:
- **Skills** for common workflows (deploy, test, add user)
- **More steering** for API Gateway, authentication patterns
- **Hooks** for automatic formatting, linting on save
- **MCP servers** for enhanced tooling (if needed)
