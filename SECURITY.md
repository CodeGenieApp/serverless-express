# Security policy

## Reporting a vulnerability

Please report security issues privately through GitHub: [report a vulnerability](https://github.com/CodeGenieApp/serverless-express/security/advisories/new). You can also find the form under **Security** > **Report a vulnerability** in this repository.

Please do **not** open a public issue, pull request or discussion for a security problem.

It helps to include:

- the affected version of `@codegenie/serverless-express`, and your Node.js version
- the event source (for example API Gateway, ALB or a Lambda function URL) and framework
- steps or a small code sample that reproduces the problem
- what an attacker could do with it

The report stays private between you and the maintainers while it is investigated. If it is confirmed, the fix is released to npm before the details are published, and you can be credited in the advisory if you would like.

## Supported versions

| Version | Security fixes |
| ------- | -------------- |
| 5.x     | Yes            |
| 4.x     | Yes            |
| < 4.0   | No             |

The older `@vendia/serverless-express` and `aws-serverless-express` packages do not receive fixes. Please move to `@codegenie/serverless-express`.
