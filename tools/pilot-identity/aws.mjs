import {
  CloudFormationClient,
  DescribeStacksCommand,
  DescribeStackResourceCommand,
} from '@aws-sdk/client-cloudformation';
import {
  CognitoIdentityProviderClient,
  AdminCreateUserCommand,
  AdminSetUserPasswordCommand,
  AdminGetUserCommand,
  AdminDeleteUserCommand,
  DescribeUserPoolClientCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, TransactWriteCommand, DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { recordsFor } from './runner.mjs';
import { site } from './oauth.mjs';

const region = 'us-east-1',
  stack = 'citatrama-testing';
export async function testingServices() {
  const options = { region, ignoreConfiguredEndpointUrls: true };
  const cf = new CloudFormationClient(options),
    cognito = new CognitoIdentityProviderClient(options);
  const db = DynamoDBDocumentClient.from(new DynamoDBClient(options));
  const {
    Stacks: [s],
  } = await cf.send(new DescribeStacksCommand({ StackName: stack }));
  const account = /^arn:aws:cloudformation:us-east-1:(\d{12}):stack\/citatrama-testing\//.exec(
    s.StackId,
  )?.[1];
  const output = (key) => s.Outputs.find((o) => o.OutputKey === key)?.OutputValue;
  if (
    !account ||
    s.StackName !== stack ||
    !s.Parameters.some((p) => p.ParameterKey === 'Stage' && p.ParameterValue === 'testing') ||
    output('SiteUrl')?.replace(/\/$/, '') !== site
  )
    throw new Error('El stack no corresponde al sitio de testing.');
  const physical = async (logical) =>
    (
      await cf.send(
        new DescribeStackResourceCommand({ StackName: stack, LogicalResourceId: logical }),
      )
    ).StackResourceDetail.PhysicalResourceId;
  const [UserPoolId, clientId, TableName] = await Promise.all(
    ['Identity', 'BrowserClient', 'KnowledgeTable'].map(physical),
  );
  if (output('TableName') !== TableName || output('UserPoolId') !== UserPoolId)
    throw new Error('Inconsistencia de recursos en el stack.');
  const cfg = {
    issuer: 'https://cognito-idp.' + region + '.amazonaws.com/' + UserPoolId,
    clientId,
    loginOrigin: 'https://citatrama-testing-' + account + '.auth.' + region + '.amazoncognito.com',
  };
  const live = async (path) => {
    const res = await fetch(site + path, {
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error('El sitio de testing no responde.');
    return res.json();
  };
  const [health, config, { UserPoolClient: client }] = await Promise.all([
    live('/api/health'),
    live('/api/config'),
    cognito.send(new DescribeUserPoolClientCommand({ UserPoolId, ClientId: clientId })),
  ]);
  if (
    health.stage !== 'testing' ||
    health.status !== 'ok' ||
    config.issuer !== cfg.issuer ||
    config.clientId !== clientId ||
    config.authorizationEndpoint !== cfg.loginOrigin + '/oauth2/authorize' ||
    config.tokenEndpoint !== cfg.loginOrigin + '/oauth2/token' ||
    !client.CallbackURLs?.includes(site + '/callback') ||
    !client.AllowedOAuthFlows?.includes('code') ||
    !client.AllowedOAuthScopes?.includes('openid') ||
    client.ClientSecret
  )
    throw new Error('Contrato Cognito distinto al de testing.');
  const attr = (attrs, key) => attrs?.find((a) => a.Name === key)?.Value;
  return {
    cfg,
    async create(u) {
      const result = await cognito.send(
        new AdminCreateUserCommand({
          UserPoolId,
          Username: u.email,
          MessageAction: 'SUPPRESS',
          ForceAliasCreation: false,
          UserAttributes: [
            { Name: 'email', Value: u.email },
            { Name: 'email_verified', Value: 'true' },
            { Name: 'given_name', Value: 'pilot-' + u.runId },
          ],
        }),
      );
      const sub = attr(result.User?.Attributes, 'sub');
      if (!sub || attr(result.User.Attributes, 'email') !== u.email)
        throw new Error('Respuesta de alta inesperada.');
      return sub;
    },
    async password(u) {
      await cognito.send(
        new AdminSetUserPasswordCommand({
          UserPoolId,
          Username: u.sub,
          Password: u.password,
          Permanent: true,
        }),
      );
    },
    async grant(u) {
      await db.send(
        new TransactWriteCommand({
          TransactItems: recordsFor(u).map((Item) => ({
            Put: { TableName, Item, ConditionExpression: 'attribute_not_exists(pk)' },
          })),
        }),
      );
    },
    async cleanRecords(u) {
      const results = await Promise.allSettled(
        recordsFor(u).map(async ({ pk, sk }) => {
          try {
            await db.send(
              new DeleteCommand({
                TableName,
                Key: { pk, sk },
                ConditionExpression: 'pilotRun = :owner',
                ExpressionAttributeValues: { ':owner': u.runId },
              }),
            );
          } catch (err) {
            if (err.name !== 'ConditionalCheckFailedException') throw err;
          }
        }),
      );
      const failure = results.find((x) => x.status === 'rejected');
      if (failure) throw failure.reason;
    },
    async cleanUser(u) {
      let user;
      try {
        user = await cognito.send(
          new AdminGetUserCommand({ UserPoolId, Username: u.sub ?? u.email }),
        );
      } catch (err) {
        if (err.name === 'UserNotFoundException') return;
        throw err;
      }
      const sub = attr(user.UserAttributes, 'sub');
      if (
        !sub ||
        attr(user.UserAttributes, 'email') !== u.email ||
        attr(user.UserAttributes, 'given_name') !== 'pilot-' + u.runId ||
        (u.sub && u.sub !== sub)
      )
        throw new Error('El usuario no conserva el marcador del ensayo.');
      try {
        await cognito.send(new AdminDeleteUserCommand({ UserPoolId, Username: sub }));
      } catch (err) {
        if (err.name !== 'UserNotFoundException') throw err;
      }
    },
  };
}
