import type {
  AdminUserRecord,
  AppState,
  AuthStatus,
  Collection,
  CollectionItem,
  CollectionScript,
  CollectionViewRecord,
  CreateInviteResponse,
  FieldDefinition,
  ImageAttachment,
  InviteRecord,
  InviteValidation,
  McpActivityItem,
  OAuthAuthorizeDetails,
  ScriptOperation,
  ScriptTestResult,
  User,
  UserRole,
  ViewConfig,
  ViewLayout,
} from "./types";

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Не удалось прочитать файл изображения"));
      }
    });
    reader.addEventListener("error", () => {
      reject(new Error("Ошибка чтения файла изображения"));
    });
    reader.readAsDataURL(file);
  });
}

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...init?.headers },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      (data as { error?: string }).error || `HTTP ${res.status}`,
      res.status,
    );
  }
  return data as T;
}

export const api = {
  // Auth & Profile
  getAuthStatus: () => request<AuthStatus>("/api/auth/status"),

  setupAdmin: (payload: {
    username: string;
    name: string;
    password: string;
    avatar_color?: string;
  }) =>
    request<{ user: User }>("/api/auth/setup", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  login: (payload: { username: string; password: string }) =>
    request<{ user: User }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  logout: () =>
    request<{ ok: boolean }>("/api/auth/logout", {
      method: "POST",
    }),

  validateInvite: (token: string) =>
    request<InviteValidation>(`/api/auth/invite/${encodeURIComponent(token)}`),

  acceptInvite: (
    token: string,
    payload: {
      username: string;
      name: string;
      password: string;
      avatar_color?: string;
    },
  ) =>
    request<{ user: User }>(`/api/auth/invite/${encodeURIComponent(token)}`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateMe: (payload: {
    name?: string;
    currentPassword?: string;
    newPassword?: string;
  }) =>
    request<{ user: User }>("/api/auth/me", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  // Admin Users & Invites
  getAdminUsers: () => request<AdminUserRecord[]>("/api/admin/users"),

  createAdminUser: (payload: {
    username: string;
    name: string;
    password: string;
    role: UserRole;
    avatar_color?: string;
  }) =>
    request<AdminUserRecord>("/api/admin/users", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateAdminUser: (
    id: number,
    payload: { name?: string; role?: UserRole; password?: string },
  ) =>
    request<AdminUserRecord>(`/api/admin/users/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  deleteAdminUser: (id: number) =>
    request<{ ok: boolean; id: number }>(`/api/admin/users/${id}`, {
      method: "DELETE",
    }),

  revokeUserSessions: (id: number) =>
    request<{ ok: boolean; revoked: number }>(
      `/api/admin/users/${id}/revoke-sessions`,
      { method: "POST" },
    ),

  getAdminInvites: () => request<InviteRecord[]>("/api/admin/invites"),

  createAdminInvite: (payload: { role?: UserRole; note?: string }) =>
    request<CreateInviteResponse>("/api/admin/invites", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  deleteAdminInvite: (id: number) =>
    request<{ ok: boolean; id: number }>(`/api/admin/invites/${id}`, {
      method: "DELETE",
    }),

  // App State
  getState: () => request<AppState>("/api/state"),

  // Collections
  getCollections: () => request<Collection[]>("/api/collections"),

  createCollection: (payload: {
    name: string;
    fields: FieldDefinition[];
    slug?: string;
    icon?: string;
  }) =>
    request<Collection>("/api/collections", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateCollection: (
    id: number,
    payload: {
      name?: string;
      fields?: FieldDefinition[];
      sort_order?: number;
      icon?: string;
    },
  ) =>
    request<Collection>(`/api/collections/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  deleteCollection: (id: number) =>
    request<{ ok: boolean; id: number }>(`/api/collections/${id}`, {
      method: "DELETE",
    }),

  // Collection Items
  getCollectionItems: (collectionId: number) =>
    request<CollectionItem[]>(`/api/collections/${collectionId}/items`),

  addCollectionItem: (
    collectionId: number,
    payload: {
      name: string;
      values: Record<string, unknown>;
      updated_by: string;
    },
  ) =>
    request<CollectionItem>(`/api/collections/${collectionId}/items`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateCollectionItem: (
    collectionId: number,
    itemId: number,
    payload: {
      name?: string;
      values?: Record<string, unknown>;
      updated_by: string;
    },
  ) =>
    request<CollectionItem>(
      `/api/collections/${collectionId}/items/${itemId}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      },
    ),

  deleteCollectionItem: (collectionId: number, itemId: number) =>
    request<{ ok: boolean; id: number }>(
      `/api/collections/${collectionId}/items/${itemId}`,
      {
        method: "DELETE",
      },
    ),

  // Collection Scripts
  getScripts: (collectionId: number) =>
    request<CollectionScript[]>(`/api/collections/${collectionId}/scripts`),

  createScript: (
    collectionId: number,
    payload: { name: string; code: string; enabled?: boolean },
  ) =>
    request<CollectionScript>(`/api/collections/${collectionId}/scripts`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateScript: (
    collectionId: number,
    scriptId: number,
    payload: { name?: string; code?: string; enabled?: boolean },
  ) =>
    request<CollectionScript>(
      `/api/collections/${collectionId}/scripts/${scriptId}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      },
    ),

  deleteScript: (collectionId: number, scriptId: number) =>
    request<{ ok: boolean; id: number }>(
      `/api/collections/${collectionId}/scripts/${scriptId}`,
      { method: "DELETE" },
    ),

  testScript: (collectionId: number, payload: { code: string }) =>
    request<ScriptTestResult>(`/api/collections/${collectionId}/scripts/test`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  // Collection Views
  getViews: (collectionId: number) =>
    request<CollectionViewRecord[]>(`/api/collections/${collectionId}/views`),

  createView: (
    collectionId: number,
    payload: {
      name: string;
      layout?: ViewLayout;
      config?: ViewConfig;
      sort_order?: number;
    },
  ) =>
    request<CollectionViewRecord>(`/api/collections/${collectionId}/views`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateView: (
    collectionId: number,
    viewId: number,
    payload: {
      name?: string;
      layout?: ViewLayout;
      config?: ViewConfig;
      sort_order?: number;
    },
  ) =>
    request<CollectionViewRecord>(
      `/api/collections/${collectionId}/views/${viewId}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      },
    ),

  deleteView: (collectionId: number, viewId: number) =>
    request<{ ok: boolean; id: number }>(
      `/api/collections/${collectionId}/views/${viewId}`,
      { method: "DELETE" },
    ),

  // Declarative Script Actions
  runAction: (payload: {
    ops: ScriptOperation[];
    userName: string;
    logMessage?: string;
  }) =>
    request<{ ok: boolean; count: number }>("/api/actions/run", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  // MCP Activity
  getMcpActivity: () => request<McpActivityItem[]>("/api/mcp/activity"),

  // OAuth 2.1 Consent & Sessions
  getOAuthAuthorizeInfo: (searchParams: string | URLSearchParams) => {
    const qs =
      typeof searchParams === "string"
        ? searchParams.replace(/^\?/, "")
        : searchParams.toString();
    return request<OAuthAuthorizeDetails>(
      `/api/oauth/authorize-info${qs ? `?${qs}` : ""}`,
    );
  },

  submitOAuthDecision: (payload: {
    decision: "approve" | "deny";
    client_id: string;
    redirect_uri: string;
    response_type: string;
    code_challenge: string;
    code_challenge_method: string;
    state?: string | null | undefined;
    scope?: string | null | undefined;
    resource?: string | null | undefined;
  }) =>
    request<{ redirectUrl: string }>("/api/oauth/decision", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  revokeOAuthAuthorization: (id: number) =>
    request<{ ok: boolean; id: number }>(`/api/oauth/tokens/${id}`, {
      method: "DELETE",
    }),

  // Uploads
  uploadImage: async (file: File): Promise<ImageAttachment> => {
    const dataUrl = await readFileAsDataUrl(file);
    const mimeMatch = /^data:([^;]+);base64,/i.exec(dataUrl);
    const mimeType =
      file.type || (mimeMatch ? mimeMatch[1] : "") || "image/jpeg";
    return request<ImageAttachment>("/api/uploads", {
      method: "POST",
      body: JSON.stringify({
        filename: file.name,
        mimeType,
        dataBase64: dataUrl,
      }),
    });
  },

  deleteUpload: (id: string) =>
    request<{ ok: boolean }>(`/api/uploads/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
};
