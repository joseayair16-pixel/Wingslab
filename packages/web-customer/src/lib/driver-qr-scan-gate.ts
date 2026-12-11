/** Evita reclamos repetidos por los múltiples fotogramas de un mismo QR. */
export class DriverQrScanGate {
  private pending = false;
  private retryRequired = false;

  begin(): boolean {
    if (this.pending || this.retryRequired) return false;
    this.pending = true;
    return true;
  }

  finish(success: boolean): void {
    this.pending = false;
    this.retryRequired = !success;
  }

  retry(): void {
    this.retryRequired = false;
  }
}
