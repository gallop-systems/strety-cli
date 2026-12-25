import type { paths } from "./generated/strety.js";

export type Method = "get" | "post" | "patch" | "delete";

/** Spec paths that define the given method. Registry entries are checked against these. */
export type PathWith<M extends Method> = {
  [P in keyof paths]: [Exclude<paths[P][M], undefined>] extends [never] ? never : P;
}[keyof paths];

/** The JSON:API `type` a POST body must carry for a path, read from the generated types. */
type CreateType<P extends PathWith<"post">> =
  paths[P]["post"] extends { requestBody: { content: { "application/vnd.api+json": { data: { type: infer T } } } } }
    ? T
    : never;

export type Action = (
  | { method: "post"; path: PathWith<"post"> }
  | { method: "delete"; path: PathWith<"delete"> }
) & {
  /** Name of the path parameter that takes the resource id. */
  idParam: string;
  description: string;
};

export interface ResourceDef<C extends PathWith<"post"> = PathWith<"post">> {
  description: string;
  /** Parent resource, for nested routes such as goal check-ins. */
  parent?: { flag: string; param: string };
  list?: PathWith<"get">;
  get?: PathWith<"get">;
  create?: C;
  /** JSON:API type sent in create/update bodies; must match the spec's create body. */
  type?: [C] extends [never] ? string : CreateType<C>;
  update?: PathWith<"patch">;
  delete?: PathWith<"delete">;
  actions?: Record<string, Action>;
}

/** Ties `type` to `create` so a mismatch with the spec fails typecheck. */
const def = <C extends PathWith<"post"> = never>(d: ResourceDef<C>): ResourceDef => d as ResourceDef;

const archive = (path: PathWith<"post"> & PathWith<"delete">, idParam: string): Record<string, Action> => ({
  archive: { method: "post", path, idParam, description: "Archive" },
  unarchive: { method: "delete", path, idParam, description: "Unarchive" },
});

export const resources = {
  todos: def({
    description: "To-dos",
    list: "/api/v1/todos",
    get: "/api/v1/todos/{id}",
    create: "/api/v1/todos",
    type: "todo",
    update: "/api/v1/todos/{id}",
    delete: "/api/v1/todos/{id}",
  }),
  goals: def({
    description: "Goals (rocks)",
    list: "/api/v1/goals",
    get: "/api/v1/goals/{id}",
    create: "/api/v1/goals",
    type: "goal",
    update: "/api/v1/goals/{id}",
    delete: "/api/v1/goals/{id}",
    actions: {
      ...archive("/api/v1/goals/{goal_id}/archive", "goal_id"),
      backlog: { method: "post", path: "/api/v1/goals/{goal_id}/backlog", idParam: "goal_id", description: "Move to backlog" },
      unbacklog: { method: "delete", path: "/api/v1/goals/{goal_id}/backlog", idParam: "goal_id", description: "Remove from backlog" },
    },
  }),
  "goal-check-ins": def({
    description: "Goal check-ins",
    parent: { flag: "goal", param: "goal_id" },
    list: "/api/v1/goals/{goal_id}/check_ins",
    get: "/api/v1/goals/{goal_id}/check_ins/{id}",
    create: "/api/v1/goals/{goal_id}/check_ins",
    type: "goal_check_in",
    update: "/api/v1/goals/{goal_id}/check_ins/{id}",
    delete: "/api/v1/goals/{goal_id}/check_ins/{id}",
  }),
  milestones: def({
    description: "Goal milestones",
    parent: { flag: "goal", param: "goal_id" },
    list: "/api/v1/goals/{goal_id}/milestones",
    get: "/api/v1/goals/{goal_id}/milestones/{id}",
    create: "/api/v1/goals/{goal_id}/milestones",
    type: "goal_milestone",
    update: "/api/v1/goals/{goal_id}/milestones/{id}",
    delete: "/api/v1/goals/{goal_id}/milestones/{id}",
  }),
  metrics: def({
    description: "Metrics (measurables)",
    list: "/api/v1/metrics",
    get: "/api/v1/metrics/{id}",
    create: "/api/v1/metrics",
    type: "metric",
    update: "/api/v1/metrics/{id}",
    delete: "/api/v1/metrics/{id}",
  }),
  "metric-check-ins": def({
    description: "Metric check-ins",
    parent: { flag: "metric", param: "metric_id" },
    list: "/api/v1/metrics/{metric_id}/check_ins",
    get: "/api/v1/metrics/{metric_id}/check_ins/{id}",
    create: "/api/v1/metrics/{metric_id}/check_ins",
    type: "metric_check_in",
    update: "/api/v1/metrics/{metric_id}/check_ins/{id}",
    delete: "/api/v1/metrics/{metric_id}/check_ins/{id}",
  }),
  issues: def({
    description: "Issues",
    list: "/api/v1/issues",
    get: "/api/v1/issues/{id}",
    create: "/api/v1/issues",
    type: "issue",
    update: "/api/v1/issues/{id}",
    delete: "/api/v1/issues/{id}",
    actions: archive("/api/v1/issues/{issue_id}/archive", "issue_id"),
  }),
  headlines: def({
    description: "Headlines",
    list: "/api/v1/headlines",
    get: "/api/v1/headlines/{id}",
    create: "/api/v1/headlines",
    type: "headline",
    update: "/api/v1/headlines/{id}",
    delete: "/api/v1/headlines/{id}",
    actions: archive("/api/v1/headlines/{headline_id}/archive", "headline_id"),
  }),
  meetings: def({ description: "Meetings", list: "/api/v1/meetings", get: "/api/v1/meetings/{id}" }),
  messages: def({
    description: "Messages",
    list: "/api/v1/messages",
    get: "/api/v1/messages/{id}",
    create: "/api/v1/messages",
    type: "message",
    update: "/api/v1/messages/{id}",
    delete: "/api/v1/messages/{id}",
  }),
  docs: def({
    description: "Docs",
    list: "/api/v1/docs",
    get: "/api/v1/docs/{id}",
    create: "/api/v1/docs",
    type: "doc",
    update: "/api/v1/docs/{id}",
    delete: "/api/v1/docs/{id}",
  }),
  "doc-folders": def({
    description: "Doc folders",
    list: "/api/v1/docs/folders",
    get: "/api/v1/docs/folders/{id}",
    create: "/api/v1/docs/folders",
    type: "doc_folder",
    update: "/api/v1/docs/folders/{id}",
    delete: "/api/v1/docs/folders/{id}",
  }),
  people: def({
    description: "People",
    list: "/api/v1/people",
    get: "/api/v1/people/{id}",
    create: "/api/v1/people",
    type: "person",
    update: "/api/v1/people/{id}",
    actions: {
      deactivate: { method: "post", path: "/api/v1/people/{id}/deactivation", idParam: "id", description: "Deactivate" },
      restore: { method: "delete", path: "/api/v1/people/{id}/deactivation", idParam: "id", description: "Restore" },
    },
  }),
  projects: def({
    description: "Projects",
    list: "/api/v1/projects",
    get: "/api/v1/projects/{id}",
    create: "/api/v1/projects",
    type: "project",
  }),
  shoutouts: def({
    description: "Shoutouts",
    list: "/api/v1/shoutouts",
    get: "/api/v1/shoutouts/{id}",
    create: "/api/v1/shoutouts",
    type: "shoutout",
    update: "/api/v1/shoutouts/{id}",
    delete: "/api/v1/shoutouts/{id}",
  }),
  teams: def({ description: "Teams", list: "/api/v1/teams", get: "/api/v1/teams/{id}" }),
  reviews: def({ description: "Performance reviews", list: "/api/v1/reviews", get: "/api/v1/reviews/{id}" }),
  "roles-charts": def({
    description: "Accountability charts",
    list: "/api/v1/roles_charts",
    get: "/api/v1/roles_charts/{id}",
  }),
  roles: def({
    description: "Roles in an accountability chart",
    parent: { flag: "chart", param: "roles_chart_id" },
    list: "/api/v1/roles_charts/{roles_chart_id}/roles",
    get: "/api/v1/roles_charts/{roles_chart_id}/roles/{id}",
  }),
  visions: def({ description: "Visions (V/TO)", list: "/api/v1/visions", get: "/api/v1/visions/{id}" }),
} satisfies Record<string, ResourceDef>;
