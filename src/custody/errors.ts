/** A refusal of the API or of this client's own checks. */
export class CustodyError extends Error {
  /**
   * On `operation_waiting` (409): the `id` of the wallet's operation that was
   * handed the enclave's half, did not succeed, and is within its ten
   * minutes and 30 seconds more. Read it by this id and relay it if it is still wanted, or ask
   * again once its time has ended. `undefined` on every other refusal.
   */
  readonly waitingOperationId?: string;

  constructor(
    message: string,
    /** The API's error code, when the API refused. */
    readonly code?: string,
    readonly status?: number,
    details?: { waitingOperationId?: string },
  ) {
    super(message);
    this.name = 'CustodyError';
    if (details?.waitingOperationId !== undefined)
      this.waitingOperationId = details.waitingOperationId;
  }
}
