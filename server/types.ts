export type FieldType =
  | "text"
  | "textarea"
  | "number"
  | "date"
  | "select"
  | "boolean"
  | "image"
  | "relation";

export interface ImageAttachment {
  id: string;
  url: string;
  filename: string;
  mimeType: string;
  size: number;
  uploadedAt: string;
}

export interface NumberUnitValue {
  value: number;
  unit: string;
}

export interface FieldDefinition {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  showInList: boolean;
  options?: string[];
  units?: string[];
  defaultUnit?: string;
  step?: number;
  stepper?: boolean;
  targetCollectionSlug?: string;
}

export interface Collection {
  id: number;
  slug: string;
  name: string;
  icon: string;
  sort_order: number;
  fields: FieldDefinition[];
  created_at: string;
}

export interface CollectionItem {
  id: number;
  collection_id: number;
  name: string;
  values: Record<string, unknown>;
  updated_by: string;
  updated_at: string;
}

export interface CollectionScript {
  id: number;
  collection_id: number;
  name: string;
  enabled: boolean;
  code: string;
  created_at: string;
  updated_at: string;
}

export type ViewLayout = "list" | "table" | "board";

export type ViewSortDir = "asc" | "desc";

export type ViewFilterOp =
  | "contains"
  | "not_contains"
  | "eq"
  | "neq"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "before"
  | "after"
  | "is_true"
  | "is_false"
  | "is_empty"
  | "is_not_empty";

export interface ViewFilter {
  id: string;
  field: string;
  op: ViewFilterOp;
  value?: string | number | boolean | null;
}

export interface ViewConfig {
  groupBy: string | null;
  sortBy: string | null;
  sortDir: ViewSortDir;
  filters: ViewFilter[];
  visibleFields: string[] | null;
  attentionOnly?: boolean;
}

export interface CollectionViewRecord {
  id: number;
  collection_id: number;
  name: string;
  layout: ViewLayout;
  config: ViewConfig;
  sort_order: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type ScriptOperation =
  | {
      type: "create_item";
      collectionSlug: string;
      name: string;
      values: Record<string, unknown>;
    }
  | {
      type: "update_item";
      collectionSlug: string;
      itemId: number;
      patch?: Record<string, unknown>;
      name?: string;
    }
  | {
      type: "upsert_item";
      collectionSlug: string;
      name: string;
      values: Record<string, unknown>;
      addToNumberField?: string;
    }
  | {
      type: "delete_item";
      collectionSlug: string;
      itemId: number;
    };

export interface ScriptAction {
  label: string;
  ops: ScriptOperation[];
  logMessage?: string;
}

export interface ScriptWidget {
  id: string;
  title: string;
  subtitle?: string;
  specs?: string[];
  body?: string;
  warnings?: string[];
  items?: string[];
  action?: ScriptAction;
}

export interface ScriptBadge {
  label: string;
  tone: "danger" | "warn" | "neutral";
}

interface ScriptAlert {
  message: string;
  tone: "warn" | "danger" | "neutral";
}

export interface ScriptSection {
  title: string;
  itemIds: number[];
}

export interface EvaluatedCollection {
  sidebarBadge: { count: number; tone: "danger" | "warn" | "neutral" } | null;
  alerts: ScriptAlert[];
  widgets: ScriptWidget[];
  rowBadges: Record<number, ScriptBadge>;
  rowActions: Record<number, ScriptAction>;
  sections: ScriptSection[] | null;
  sortOrder: number[] | null;
  scriptErrors: Array<{ scriptId: number; scriptName: string; error: string }>;
}

export interface ActionLog {
  id: number;
  collection_id: number | null;
  message: string;
  user_name: string;
  created_at: string;
}

export type UserRole = "admin" | "member";

export interface User {
  id: number;
  username: string;
  name: string;
  role: UserRole;
  avatar_color: string;
  created_at: string;
  last_login_at: string | null;
}

export interface AdminUserRecord extends User {
  active_sessions: number;
  oauth_clients: number;
}

export interface InviteRecord {
  id: number;
  role: UserRole;
  note: string;
  created_by_name: string;
  created_at: string;
  expires_at: string;
  used_by_name: string | null;
  used_at: string | null;
}

export interface AuthStatus {
  needsSetup: boolean;
  authenticated: boolean;
  user: User | null;
}

export interface McpActivityItem {
  id: number;
  user_name: string;
  token_label: string;
  tool_name: string;
  summary: string;
  created_at: string;
}

export type OAuthTokenAuthMethod = "none" | "client_secret_post";

export interface OAuthClientRecord {
  id: number;
  client_id: string;
  client_name: string;
  redirect_uris: string[];
  client_secret_hash: string | null;
  token_endpoint_auth_method: OAuthTokenAuthMethod;
  created_at: string;
}

export interface OAuthCodeRecord {
  id: number;
  code_hash: string;
  client_id: string;
  user_id: number;
  user_name: string;
  user_role: UserRole;
  redirect_uri: string;
  scope: string;
  code_challenge: string;
  code_challenge_method: string;
  resource: string | null;
  expires_at: string;
  used_at: string | null;
}

export interface OAuthAuthorizationRecord {
  id: number;
  client_id: string;
  client_name: string;
  user_id: number;
  user_name: string;
  scope: string;
  created_at: string;
  last_used_at: string | null;
  access_expires_at: string;
  refresh_expires_at: string;
}

export interface OAuthAccessTokenAuthRecord extends OAuthAuthorizationRecord {
  user_role: UserRole;
}

export interface OAuthRefreshTokenRecord extends OAuthAuthorizationRecord {
  user_role: UserRole;
  refresh_token_hash: string;
  revoked_at: string | null;
}

export interface OAuthAuthorizeDetails {
  client_id: string;
  client_name: string;
  redirect_uri: string;
  redirect_host: string;
  scope: string;
  granted_scopes: string[];
  state: string | null;
}
