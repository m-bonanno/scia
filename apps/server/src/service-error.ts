import type { IntegrationId } from '@scia/contracts';
import { CodeFailure, type ServiceFailure, type UnlockFailure } from '@scia/core';

// A service refused, or did not answer. What it carries is safe to log: never a key, never a
// link.
export class ServiceError extends Error {
  override readonly name = 'ServiceError';
  readonly service: IntegrationId;
  readonly failure: ServiceFailure | UnlockFailure;
  // The service's own code, for the log.
  readonly code: string | null;
  // The service did not answer, or says it is under maintenance: the same is asked again later. An
  // answer Scia does not understand is not: it may be all there is for this link.
  readonly passing: boolean;

  constructor(
    service: IntegrationId,
    failure: ServiceFailure | UnlockFailure,
    message: string,
    options: ErrorOptions & { readonly code?: string; readonly passing?: boolean } = {},
  ) {
    super(message, options);
    this.passing = options.passing ?? false;
    this.service = service;
    this.failure = failure;
    this.code = options.code ?? null;
  }
}

// A code to confirm on the service's site that no longer gives a key: its time ran out, or the
// service no longer knows it (#136). Never a download's failure.
export class CodeExpiredError extends Error {
  override readonly name = 'CodeExpiredError';
  readonly service: IntegrationId;
  readonly failure = CodeFailure.Expired;

  constructor(service: IntegrationId, message: string, options: ErrorOptions = {}) {
    super(message, options);
    this.service = service;
  }
}
