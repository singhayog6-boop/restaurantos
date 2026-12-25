import type { Tenant } from '../types';

export type LifecycleState =
  | 'INITIALIZING'
  | 'RESTORING_SESSION'
  | 'SIGNED_OUT'
  | 'LOADING_MEMBERSHIPS'
  | 'SELECTING_TENANT'
  | 'LOADING_WORKSPACE'
  | 'READY'
  | 'ERROR';

export type WorkspaceState = 'IDLE' | 'LOADING' | 'READY' | 'ERROR';
export type WorkspaceModuleState = 'LOADING' | 'READY' | 'EMPTY' | 'FORBIDDEN' | 'ERROR' | 'STALE';
export type WorkspaceModuleName = 'menu' | 'orders' | 'tables' | 'outlets' | 'staff' | 'inventory' | 'billing';

export interface EpochRequest {
  id: number;
  signal: AbortSignal;
}

/** Cancels superseded work and provides a monotonically increasing commit guard. */
export class RequestEpoch {
  private value = 0;
  private controller: AbortController | null = null;

  get currentId(): number {
    return this.value;
  }

  begin(): EpochRequest {
    this.controller?.abort();
    this.controller = new AbortController();
    return { id: ++this.value, signal: this.controller.signal };
  }

  invalidate(): void {
    this.value += 1;
    this.controller?.abort();
    this.controller = null;
  }

  isCurrent(id: number): boolean {
    return id === this.value;
  }
}

export interface WorkspaceMembership {
  id: string;
  tenantId: string;
  role: string;
  tenant?: Tenant | null;
}

export type TenantSelection =
  | { kind: 'NO_MEMBERSHIPS' }
  | { kind: 'SELECT_TENANT' }
  | { kind: 'SELECTED'; membership: WorkspaceMembership };


export function errorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return fallback;
}
