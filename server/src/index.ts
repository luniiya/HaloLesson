import { MAX_IMPORT_BYTES, APP_VERSION, HALOLESSON_FILE_EXTENSION, isSubjectIcon, type ExportFile, MAX_AVATAR_LENGTH, SUBJECT_COLORS, type ItemKind, type Settings, type SubjectColor, type SubjectType, type Tier, type User } from "@halolesson/shared";
import { resolve, sep } from "node:path";
import {
  adminCreateUser,
  adminUpdateUser,
  clearSessionCookie,
  deleteOwnAccount,
  deleteUser,
  endSession,
  ForbiddenError,
  listSessions,
  listUsers,
  login,
  register,
  revokeOtherSessions,
  revokeSession,
  sessionCookie,
  tokenFromRequest,
  updateAccount,
  userCount,
  userFromRequest,
} from "./auth";
import { authorRoutes, ankiRest } from "./agent/anki";
import { withAnkiEvents } from "./anki/store";
import { AnkiWriteError, forgetMirror, mediaResponse, undoAnki, ankiDecks, ankiNextCard, ankiStatus, answerAnkiCard, linkAnki, redownloadAnki, sweepOrphans, syncAnki, unlinkAnki, updateReviewKeys } from "./anki";
import { handleMcp } from "./agent/mcp";
import { AgentError } from "./errors";
import { publicOrigin } from "./origin";
import { createTransfer, purgeTransfers, receiveUpload, sendDownload } from "./transfers";
import { parseAuthorNotes, patchAuthorNotes, readAuthorNotes } from "./authorNotes";
import { lintSkill, lintSubject } from "./lint";
import { readExercises, readSkill, readLint, commit, readAnkiDecks, readAnkiNextCard, readAnkiStatus, readExport, readImportPreview, readLibrary, readInsight, readProgress, readStats, readSubject, report, setAnkiReviewKeys } from "./agent/ops";
import { buildAgentPrompt, buildAgentSpec } from "./agent/prompt";
import { agentFromRequest, createAgentToken, listAgentTokens, RateLimitError, revokeAgentToken, type AgentAuth } from "./agent/tokens";
import { buildExport, checkImportOptions, getExportStats, importSubjects, parseImport, previewImport } from "./dataExport";
import { readUpload, toHalolesson } from "./halolessonFile";
import { eventStream, libraryChanged } from "./events";
import { answerSession, getSession, openCheatsheet, quitSession, startSession } from "./practice";
import { skillInsight } from "./recommender";
import { searchLibrary } from "./search";
import { getSettings, updateSettings } from "./settings";
import { checkStatsOptions, getStats } from "./stats";
import { copySharedSubject, createShareLink, getShareLink, getSharedSubject, revokeShareLink } from "./shares";
import { createFolder, getLibrary, moveItem, purgeTrash, restoreItem, setArchived, trashItem, updateFolder } from "./library";
import { createSubject, getSubject, listSubjects, updateSubject } from "./subjects";
import { createRegion, createSkill, deleteRegion, deleteSkill, linkSkills, ownedGraphSkill, unlinkSkills, updateRegion, updateSkill } from "./skillGraph";

class UnauthorizedError extends Error {}

function requireUser(req: Request): User {
  const user = userFromRequest(req);
  if (!user) throw new UnauthorizedError();
  return user;
}

function requireAdmin(req: Request): User {
  const user = requireUser(req);
  if (!user.isAdmin) throw new ForbiddenError("Admins only");
  return user;
}

function errorResponse(error: unknown) {
  if (error instanceof AgentError) return Response.json({ error: error.message, code: error.code, ...error.extra }, { status: error.status });
  if (error instanceof UnauthorizedError) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (error instanceof ForbiddenError) return Response.json({ error: error.message }, { status: 403 });
  if (error instanceof SyntaxError) return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  const message = error instanceof Error ? error.message : "Something went wrong";
  if (error instanceof AnkiWriteError) return Response.json({ error: message, code: error.code }, { status: 409 });
  const status = message.endsWith("not found") ? 404 : 400;
  return Response.json({ error: message }, { status });
}

async function body(req: Request): Promise<Record<string, unknown>> {
  const value: unknown = await req.json();
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid request body");
  return value as Record<string, unknown>;
}

function stringField(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function itemKind(value: unknown): ItemKind {
  if (value === "subject" || value === "folder") return value;
  throw new Error("kind must be subject or folder");
}

function optionalId(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function optionalColor(value: unknown): SubjectColor | undefined {
  return SUBJECT_COLORS.includes(value as SubjectColor) ? (value as SubjectColor) : undefined;
}

// A write to the library structure (folders, order, archive, trash): run it,
// then tell every open tab and agent that the whole library changed.
async function libraryWrite(req: Request, run: (userId: string, input: Record<string, unknown>) => unknown, status = 200) {
  try {
    const user = requireUser(req);
    const result = run(user.id, await body(req));
    libraryChanged(user.id, null);
    return Response.json(result ?? { ok: true }, { status });
  } catch (error) {
    return errorResponse(error);
  }
}

// A change to one subject's skill map: listeners for that subject refresh, and
// the response is the updated map (with the new layout) plus any created id.
async function graphWrite(req: Request, run: (userId: string, input: Record<string, unknown>) => { subjectId: string; id?: string }, status = 200) {
  try {
    const user = requireUser(req);
    const input = req.method === "DELETE" || req.method === "PUT" ? {} : await body(req);
    const { subjectId, id } = run(user.id, input);
    libraryChanged(user.id, subjectId);
    return Response.json({ ...(id ? { id } : {}), detail: getSubject(user.id, subjectId) }, { status });
  } catch (error) {
    return errorResponse(error);
  }
}

function downloadName(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "subject";
  return `halolesson-${slug}-${new Date().toISOString().slice(0, 10)}${HALOLESSON_FILE_EXTENSION}`;
}

function halolessonDownload(file: ExportFile, filename: string) {
  return new Response(toHalolesson(file) as BodyInit, {
    headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${filename}"` },
  });
}

// An import upload is the raw file (.halolesson zip or JSON) as the request body.
async function readImport(req: Request) {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_IMPORT_BYTES) throw new Error("Import files must be 10 MB or smaller");
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length > MAX_IMPORT_BYTES) throw new Error("Import files must be 10 MB or smaller");
  return parseImport(readUpload(bytes));
}

const queryParams = (req: Request) => Object.fromEntries(new URL(req.url).searchParams);

function noStore(response: Response) {
  response.headers.set("Cache-Control", "no-store");
  return response;
}

async function agentRoute(req: Request, handler: (auth: AgentAuth) => unknown, status = 200) {
  try {
    const auth = agentFromRequest(req);
    if (!auth) {
      return Response.json(
        { error: "Missing or revoked token. Ask the user to copy a new agent prompt", code: "UNAUTHORIZED" },
        { status: 401, headers: { "WWW-Authenticate": "Bearer" } },
      );
    }
    return Response.json(await handler(auth), { status });
  } catch (error) {
    if (error instanceof AgentError) return Response.json({ error: error.message, code: error.code, ...error.extra }, { status: error.status });
    if (error instanceof RateLimitError) return Response.json({ error: error.message, code: "RATE_LIMITED" }, { status: 429 });
    if (error instanceof SyntaxError) return Response.json({ error: "Invalid JSON body", code: "INVALID" }, { status: 400 });
    const message = error instanceof Error ? error.message : "Something went wrong";
    return Response.json({ error: message, code: message.endsWith("not found") ? "NOT_FOUND" : "INVALID" }, { status: message.endsWith("not found") ? 404 : 400 });
  }
}

// A signed-in user's JSON route.
async function userRoute(req: Request, handler: (user: User) => unknown) {
  try {
    return Response.json(await handler(requireUser(req)));
  } catch (error) {
    return errorResponse(error);
  }
}

const webRoot = resolve(import.meta.dir, "../../web/dist");

const server = Bun.serve({
  port: Number(process.env.PORT) || 7246,
  // Above the event stream's 15s ping, so idle SSE connections stay open.
  idleTimeout: 30,
  routes: {
    "/api/health": () => Response.json({ status: "ok", version: APP_VERSION }),
    "/api/auth/register": {
      POST: async (req) => {
        try {
          const input = await body(req);
          const { user, token } = await register(
            stringField(input.username),
            stringField(input.password),
            input.email === null ? null : stringField(input.email),
            req.headers.get("user-agent"),
          );
          return Response.json(user, { status: 201, headers: { "Set-Cookie": sessionCookie(token) } });
        } catch (error) {
          return errorResponse(error);
        }
      },
    },
    "/api/auth/login": {
      POST: async (req) => {
        try {
          const input = await body(req);
          const { user, token } = await login(stringField(input.identifier), stringField(input.password), req.headers.get("user-agent"));
          return Response.json(user, { headers: { "Set-Cookie": sessionCookie(token) } });
        } catch (error) {
          return errorResponse(error);
        }
      },
    },
    "/api/auth/logout": {
      POST: (req) => {
        endSession(req);
        return new Response(null, { status: 204, headers: { "Set-Cookie": clearSessionCookie() } });
      },
    },
    "/api/auth/me": (req) => {
      const user = userFromRequest(req);
      return user ? Response.json(user) : Response.json({ error: "Not signed in" }, { status: 401 });
    },
    "/api/settings": () => Response.json(getSettings()),
    "/api/setup-status": () => Response.json({ needsSetup: userCount() === 0 }),
    "/api/account": {
      PATCH: async (req) => {
        try {
          const user = requireUser(req);
          const input = await body(req);
          const avatar = input.avatar === null ? null : optionalString(input.avatar);
          if (avatar && (avatar.length > MAX_AVATAR_LENGTH || !/^data:image\/(png|jpeg|webp);base64,/.test(avatar))) {
            throw new Error("Avatar must be a PNG, JPEG or WebP image under 400 KB");
          }
          return Response.json(await updateAccount(user.id, tokenFromRequest(req), {
            username: optionalString(input.username),
            email: input.email === null ? null : optionalString(input.email),
            password: optionalString(input.password) || undefined,
            avatar,
            accentColor: input.accentColor === null ? null : optionalString(input.accentColor),
            secondaryColor: input.secondaryColor === null ? null : optionalString(input.secondaryColor),
            currentPassword: optionalString(input.currentPassword),
          }));
        } catch (error) {
          return errorResponse(error);
        }
      },
      DELETE: async (req) => {
        try {
          const user = requireUser(req);
          const input = await body(req);
          await deleteOwnAccount(user.id, stringField(input.currentPassword));
          forgetMirror(user.id);
          return new Response(null, { status: 204, headers: { "Set-Cookie": clearSessionCookie() } });
        } catch (error) {
          return errorResponse(error);
        }
      },
    },
    "/api/account/sessions": {
      GET: (req) => {
        try {
          return Response.json(listSessions(requireUser(req).id, tokenFromRequest(req)));
        } catch (error) {
          return errorResponse(error);
        }
      },
      DELETE: (req) => {
        try {
          revokeOtherSessions(requireUser(req).id, tokenFromRequest(req));
          return new Response(null, { status: 204 });
        } catch (error) {
          return errorResponse(error);
        }
      },
    },
    "/api/account/sessions/:id": {
      DELETE: (req) => {
        try {
          revokeSession(requireUser(req).id, req.params.id);
          return new Response(null, { status: 204 });
        } catch (error) {
          return errorResponse(error);
        }
      },
    },
    "/api/export/stats": (req) => {
      try {
        return Response.json(getExportStats(requireUser(req).id));
      } catch (error) {
        return errorResponse(error);
      }
    },
    "/api/export": (req) => {
      try {
        const user = requireUser(req);
        return halolessonDownload(buildExport(user.id), `halolesson-backup-${new Date().toISOString().slice(0, 10)}${HALOLESSON_FILE_EXTENSION}`);
      } catch (error) {
        return errorResponse(error);
      }
    },
    "/api/import/preview": {
      POST: async (req) => {
        try {
          const user = requireUser(req);
          return Response.json(previewImport(user.id, await readImport(req)));
        } catch (error) {
          return errorResponse(error);
        }
      },
    },
    "/api/import": {
      POST: async (req) => {
        try {
          const user = requireUser(req);
          const { folders, subjects } = await readImport(req);
          // Choices ride in the query so the body stays the untouched file.
          const raw = new URL(req.url).searchParams.get("options");
          const result = importSubjects(user.id, subjects, folders, checkImportOptions(raw ? JSON.parse(raw) : undefined, subjects.length));
          libraryChanged(user.id, null);
          return Response.json(result, { status: 201 });
        } catch (error) {
          return errorResponse(error);
        }
      },
    },
    "/api/admin/users": {
      GET: (req) => {
        try {
          requireAdmin(req);
          return Response.json(listUsers());
        } catch (error) {
          return errorResponse(error);
        }
      },
      POST: async (req) => {
        try {
          requireAdmin(req);
          const input = await body(req);
          const user = await adminCreateUser(
            stringField(input.username),
            stringField(input.password),
            stringField(input.email) || null,
            input.isAdmin === true,
          );
          return Response.json(user, { status: 201 });
        } catch (error) {
          return errorResponse(error);
        }
      },
    },
    "/api/admin/users/:id": {
      PATCH: async (req) => {
        try {
          const admin = requireAdmin(req);
          const input = await body(req);
          return Response.json(await adminUpdateUser(admin.id, req.params.id, {
            isAdmin: typeof input.isAdmin === "boolean" ? input.isAdmin : undefined,
            password: optionalString(input.password) || undefined,
          }));
        } catch (error) {
          return errorResponse(error);
        }
      },
      DELETE: (req) => {
        try {
          const admin = requireAdmin(req);
          if (req.params.id === admin.id) throw new Error("Delete your own account from Account settings");
          deleteUser(req.params.id);
          forgetMirror(req.params.id);
          return new Response(null, { status: 204 });
        } catch (error) {
          return errorResponse(error);
        }
      },
    },
    "/api/admin/settings": {
      PATCH: async (req) => {
        try {
          requireAdmin(req);
          const input = await body(req);
          const updates: Partial<Settings> = {};
          for (const key of ["signupEnabled", "requireStrongPasswords", "requireEmail"] as const) {
            if (typeof input[key] === "boolean") updates[key] = input[key];
          }
          return Response.json(updateSettings(updates));
        } catch (error) {
          return errorResponse(error);
        }
      },
    },
    "/api/events": (req) => {
      try {
        const id = requireUser(req).id;
        return withAnkiEvents(eventStream(req, id), id);
      } catch (error) {
        return errorResponse(error);
      }
    },
    "/api/agent/tokens": {
      GET: (req) => {
        try {
          return Response.json(listAgentTokens(requireUser(req).id));
        } catch (error) {
          return errorResponse(error);
        }
      },
      POST: async (req) => {
        try {
          const user = requireUser(req);
          const input = await body(req);
          const topic = stringField(input.topic).trim().slice(0, 200);
          const { token, secret } = createAgentToken(user.id, stringField(input.name) || topic || "Agent");
          return Response.json({ token, secret, prompt: buildAgentPrompt(publicOrigin(req), secret, topic) }, { status: 201 });
        } catch (error) {
          return errorResponse(error);
        }
      },
    },
    "/api/agent/tokens/:id": {
      DELETE: (req) => {
        try {
          revokeAgentToken(requireUser(req).id, req.params.id);
          return new Response(null, { status: 204 });
        } catch (error) {
          return errorResponse(error);
        }
      },
    },
    "/api/agent/spec": (req) => new Response(buildAgentSpec(publicOrigin(req)), { headers: { "Content-Type": "text/plain; charset=utf-8" } }),
    "/api/agent/library": (req) => agentRoute(req, (auth) => readLibrary(auth.user.id)),
    "/api/agent/subjects/:id": (req) => agentRoute(req, (auth) => readSubject(auth.user.id, req.params.id, queryParams(req))),
    "/api/agent/skills/:id": { GET: req => agentRoute(req, auth => readSkill(auth.user.id, req.params.id, queryParams(req))) },
    "/api/agent/exercises": { GET: req => agentRoute(req, auth => readExercises(auth.user.id, queryParams(req))) },
    "/api/agent/lint": { GET: req => agentRoute(req, auth => readLint(auth.user.id, queryParams(req))) },
    "/api/agent/transfers": {
      POST: async req => noStore(await agentRoute(req, async auth =>
        createTransfer({ userId: auth.user.id, tokenId: auth.tokenId }, publicOrigin(req), await req.json()))),
    },
    "/api/transfers/:token": async req => {
      try {
        if (req.method === "GET") return sendDownload(req.params.token);
        return noStore(Response.json(await receiveUpload(req.params.token, req)));
      } catch (error) {
        return noStore(errorResponse(error));
      }
    },
    "/api/agent/skills/:id/insight": (req) => agentRoute(req, (auth) => readInsight(auth.user.id, req.params.id)),
    "/api/agent/progress": (req) => agentRoute(req, (auth) => readProgress(auth.user.id, new URL(req.url).searchParams.get("subjectId") || undefined)),
    "/api/agent/stats": (req) => agentRoute(req, (auth) => {
      const params = new URL(req.url).searchParams;
      return readStats(auth.user.id, { subjectId: params.get("subjectId"), days: params.get("days"), tzOffset: params.get("tzOffset") });
    }),
    "/api/agent/export": (req) => agentRoute(req, (auth) => readExport(auth.user.id, new URL(req.url).searchParams.get("subjectId") || undefined)),
    "/api/agent/import/preview": {
      POST: (req) => agentRoute(req, async (auth) => readImportPreview(auth.user.id, await req.json())),
    },
    "/api/agent/commits": {
      POST: (req) => agentRoute(req, async (auth) => commit(auth.user.id, await req.json())),
    },
    "/api/agent/anki": (req) => agentRoute(req, (auth) => readAnkiStatus(auth.user.id)),
    ...authorRoutes(
      "/api/agent/anki",
      (op) => (req) => agentRoute(req, (auth) => ankiRest(auth.user.id, op, req)),
      (req) => agentRoute(req, (auth) => readAnkiDecks(auth.user.id, { tzOffset: new URL(req.url).searchParams.get("tzOffset") })),
    ),
    "/api/agent/anki/decks/:id/next": (req) =>
      agentRoute(req, (auth) =>
        readAnkiNextCard(auth.user.id, { deckId: req.params.id, tzOffset: new URL(req.url).searchParams.get("tzOffset") }),
      ),
    "/api/agent/anki/keys": {
      PUT: (req) => agentRoute(req, async (auth) => setAnkiReviewKeys(auth.user.id, await req.json())),
    },
    "/api/agent/reports": {
      POST: (req) => agentRoute(req, async (auth) => report(auth.user.id, auth.tokenId, await req.json()), 201),
    },
    "/mcp": handleMcp,
    "/api/subjects": {
      GET: (req) => {
        try {
          return Response.json(listSubjects(requireUser(req).id));
        } catch (error) {
          return errorResponse(error);
        }
      },
      POST: async (req) => {
        try {
          const user = requireUser(req);
          const input = await body(req);
          const color = SUBJECT_COLORS.includes(input.color as SubjectColor) ? (input.color as SubjectColor) : "green";
          const subject = createSubject(
            user.id,
            stringField(input.name),
            stringField(input.description),
            color,
            stringField(input.gradientStart) || "#58cc02",
            stringField(input.gradientEnd) || "#1cb0f6",
            {
              icon: isSubjectIcon(input.icon) ? input.icon : null,
              folderId: optionalId(input.folderId),
              type: input.type === undefined ? undefined : (input.type as SubjectType),
              level: input.level === undefined ? undefined : (input.level as number | null),
              notes: optionalString(input.notes),
              unlockInOrder: input.unlockInOrder === undefined ? undefined : (input.unlockInOrder as boolean),
              unlockTier: input.unlockTier === undefined ? undefined : (input.unlockTier as Tier),
            },
          );
          libraryChanged(user.id, subject.id);
          return Response.json(subject, { status: 201 });
        } catch (error) {
          return errorResponse(error);
        }
      },
    },
    "/api/subjects/:id": {
      GET: (req) => {
        try {
          return Response.json(getSubject(requireUser(req).id, req.params.id));
        } catch (error) {
          return errorResponse(error);
        }
      },
      PATCH: (req) =>
        libraryWrite(req, (userId, input) =>
          updateSubject(userId, req.params.id, {
            name: optionalString(input.name),
            description: optionalString(input.description),
            color: optionalColor(input.color),
            gradientStart: optionalString(input.gradientStart),
            gradientEnd: optionalString(input.gradientEnd),
            icon: input.icon === null ? null : isSubjectIcon(input.icon) ? input.icon : undefined,
            level: input.level === undefined ? undefined : (input.level as number | null),
            notes: optionalString(input.notes),
            unlockInOrder: input.unlockInOrder === undefined ? undefined : (input.unlockInOrder as boolean),
            unlockTier: input.unlockTier === undefined ? undefined : (input.unlockTier as Tier),
          }),
        ),
    },
    "/api/library": {
      GET: (req) => {
        try {
          return Response.json(getLibrary(requireUser(req).id));
        } catch (error) {
          return errorResponse(error);
        }
      },
    },
    "/api/folders": {
      POST: (req) => libraryWrite(req, (userId, input) => createFolder(userId, stringField(input.name), optionalString(input.color), optionalId(input.parentId), input.icon), 201),
    },
    "/api/folders/:id": {
      PATCH: (req) => libraryWrite(req, (userId, input) => updateFolder(userId, req.params.id, { name: optionalString(input.name), color: optionalString(input.color), icon: input.icon })),
    },
    "/api/library/move": {
      POST: (req) =>
        libraryWrite(req, (userId, input) =>
          moveItem(userId, itemKind(input.kind), stringField(input.id), optionalId(input.parentId), typeof input.index === "number" ? input.index : undefined),
        ),
    },
    "/api/library/archive": {
      POST: (req) => libraryWrite(req, (userId, input) => setArchived(userId, itemKind(input.kind), stringField(input.id), input.archived !== false)),
    },
    // Trash and restore only: nothing here (or anywhere) deletes permanently.
    // The 30-day purge below is the only way trashed items are ever removed.
    "/api/library/trash": {
      POST: (req) => libraryWrite(req, (userId, input) => trashItem(userId, itemKind(input.kind), stringField(input.id))),
    },
    "/api/library/restore": {
      POST: (req) => libraryWrite(req, (userId, input) => restoreItem(userId, itemKind(input.kind), stringField(input.id))),
    },
    "/api/subjects/:id/skills": {
      POST: (req) => graphWrite(req, (userId, input) => ({ subjectId: req.params.id, ...createSkill(userId, req.params.id, input) }), 201),
    },
    "/api/subjects/:id/regions": {
      POST: (req) => graphWrite(req, (userId, input) => ({ subjectId: req.params.id, ...createRegion(userId, req.params.id, input) }), 201),
    },
    "/api/skills/:id": {
      PATCH: (req) => graphWrite(req, (userId, input) => updateSkill(userId, req.params.id, input)),
      DELETE: (req) => graphWrite(req, (userId) => deleteSkill(userId, req.params.id)),
    },
    "/api/skills/:id/links/:other": {
      PUT: (req) => graphWrite(req, (userId) => linkSkills(userId, req.params.id, req.params.other)),
      DELETE: (req) => graphWrite(req, (userId) => unlinkSkills(userId, req.params.id, req.params.other)),
    },
    "/api/regions/:id": {
      PATCH: (req) => graphWrite(req, (userId, input) => updateRegion(userId, req.params.id, input)),
      DELETE: (req) => graphWrite(req, (userId) => deleteRegion(userId, req.params.id)),
    },
    "/api/subjects/:id/export": (req) => {
      try {
        const file = buildExport(requireUser(req).id, req.params.id);
        return halolessonDownload(file, downloadName(file.subjects[0]!.name));
      } catch (error) {
        return errorResponse(error);
      }
    },
    "/api/subjects/:id/share": {
      GET: (req) => {
        try {
          return Response.json({ link: getShareLink(requireUser(req).id, req.params.id) });
        } catch (error) {
          return errorResponse(error);
        }
      },
      POST: (req) => {
        try {
          return Response.json({ link: createShareLink(requireUser(req).id, req.params.id) });
        } catch (error) {
          return errorResponse(error);
        }
      },
      DELETE: (req) => {
        try {
          revokeShareLink(requireUser(req).id, req.params.id);
          return new Response(null, { status: 204 });
        } catch (error) {
          return errorResponse(error);
        }
      },
    },
    "/api/shared/:token": (req) => {
      try {
        return Response.json(getSharedSubject(requireUser(req).id, req.params.token));
      } catch (error) {
        return errorResponse(error);
      }
    },
    "/api/shared/:token/copy": {
      POST: (req) => {
        try {
          const user = requireUser(req);
          const subject = copySharedSubject(user.id, req.params.token);
          libraryChanged(user.id, subject.id);
          return Response.json(subject, { status: 201 });
        } catch (error) {
          return errorResponse(error);
        }
      },
    },
    "/api/skills/:id/sessions": {
      POST: async (req) => {
        try {
          const input = await body(req);
          return Response.json(startSession(requireUser(req).id, req.params.id, input.tier), { status: 201 });
        } catch (error) {
          return errorResponse(error);
        }
      },
    },
    "/api/subjects/:id/lint": { GET: req => userRoute(req, user => lintSubject(user.id, req.params.id)) },
    "/api/skills/:id/lint": { GET: req => userRoute(req, user => lintSkill(user.id, req.params.id)) },
    "/api/skills/:id/author-notes": {
      GET: req => userRoute(req, user => readAuthorNotes(user.id, req.params.id)),
      PATCH: req => graphWrite(req, (userId, input) => {
        const { subjectId } = ownedGraphSkill(userId, req.params.id);
        readAuthorNotes(userId, req.params.id);
        patchAuthorNotes(req.params.id, parseAuthorNotes(input));
        return { subjectId };
      }),
    },
    "/api/skills/:id/insight": (req) => {
      try {
        const userId = requireUser(req).id;
        ownedGraphSkill(userId, req.params.id);
        return Response.json(skillInsight(userId, req.params.id));
      } catch (error) {
        return errorResponse(error);
      }
    },
    "/api/sessions/:id": (req) => {
      try {
        return Response.json(getSession(requireUser(req).id, req.params.id));
      } catch (error) {
        return errorResponse(error);
      }
    },
    "/api/sessions/:id/cheatsheet": {
      POST: (req) => {
        try {
          return Response.json(openCheatsheet(requireUser(req).id, req.params.id));
        } catch (error) {
          return errorResponse(error);
        }
      },
    },
    "/api/sessions/:id/quit": {
      POST: (req) => {
        try {
          return Response.json(quitSession(requireUser(req).id, req.params.id));
        } catch (error) {
          return errorResponse(error);
        }
      },
    },
    "/api/stats": (req) => {
      try {
        const params = new URL(req.url).searchParams;
        return Response.json(getStats(requireUser(req).id, checkStatsOptions({ subjectId: params.get("subjectId"), days: params.get("days"), tzOffset: params.get("tzOffset") })));
      } catch (error) {
        return errorResponse(error);
      }
    },
    // Anki link (see anki/index.ts). The agent API has the same operations.
    "/api/anki": {
      GET: (req) => userRoute(req, (user) => ankiStatus(user.id)),
      DELETE: (req) => userRoute(req, (user) => unlinkAnki(user.id, { discardPending: new URL(req.url).searchParams.get("discardPending") === "1" })),
    },
    // The search bar (Ctrl/Cmd+K) is for people only, so it has no agent twin: agents read the whole library.
    "/api/search": (req) => userRoute(req, (user) => {
      const params = new URL(req.url).searchParams;
      return searchLibrary(user.id, { q: params.get("q"), limit: params.get("limit") });
    }),
    "/api/anki/keys": {
      PUT: (req) => userRoute(req, async (user) => updateReviewKeys(user.id, await body(req))),
    },
    "/api/anki/link": {
      POST: (req) => userRoute(req, async (user) => linkAnki(user.id, await body(req))),
    },
    "/api/anki/sync": {
      POST: (req) => userRoute(req, async (user) => syncAnki(user.id, await body(req))),
    },
    "/api/anki/download": {
      POST: (req) => userRoute(req, async (user) => redownloadAnki(user.id, await body(req))),
    },
    ...authorRoutes(
      "/api/anki",
      (op) => (req) => userRoute(req, (user) => ankiRest(user.id, op, req, true)),
      (req) => userRoute(req, (user) => ankiDecks(user.id, { tzOffset: new URL(req.url).searchParams.get("tzOffset") })),
    ),
    "/api/anki/decks/:id/next": (req) =>
      userRoute(req, (user) => {
        const params = new URL(req.url).searchParams;
        return ankiNextCard(user.id, { deckId: req.params.id, tzOffset: params.get("tzOffset") });
      }),
    "/api/anki/undo": {
      POST: (req) => userRoute(req, async (user) => undoAnki(user.id, await body(req))),
    },
    "/api/anki/media/:name": {
      GET: (req) => {
        try {
          return mediaResponse(requireUser(req).id, req.params.name);
        } catch (error) {
          return errorResponse(error);
        }
      },
    },
    "/api/anki/answer": {
      POST: (req) => userRoute(req, async (user) => answerAnkiCard(user.id, await body(req))),
    },
    "/api/sessions/:id/answer": {
      POST: async (req) => {
        try {
          const input = await body(req);
          return Response.json(answerSession(requireUser(req).id, req.params.id, input.exerciseId, input.answer, input.durationMs));
        } catch (error) {
          return errorResponse(error);
        }
      },
    },
  },
  async fetch(req) {
    const pathname = decodeURIComponent(new URL(req.url).pathname);
    if (pathname.startsWith("/api/")) return Response.json({ error: "Not found" }, { status: 404 });

    if (pathname !== "/") {
      const path = resolve(webRoot, `.${pathname}`);
      if (!path.startsWith(`${webRoot}${sep}`)) return new Response("Forbidden", { status: 403 });
      const file = Bun.file(path);
      if (await file.exists()) return new Response(file);
    }
    const index = Bun.file(resolve(webRoot, "index.html"));
    if (await index.exists()) return new Response(index);
    return new Response("Web app not built. Run bun run build or use the Vite dev server.", { status: 503 });
  },
});

purgeTrash();
sweepOrphans();
setInterval(() => { purgeTrash(); purgeTransfers(); }, 60 * 60 * 1000).unref();

console.log(`haloLesson server listening on http://localhost:${server.port}`);
