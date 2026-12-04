import { getJson } from "../../lib/auth-client";
import type {
  Area,
  Member,
  PaginatedProjects,
  Project,
  View,
} from "./dashboard.types";

export const navItems: Array<{ id: View; label: string; icon: string }> = [
  { id: "dashboard", label: "Dashboard", icon: "/unicore/nav-dashboard.svg" },
  { id: "areas", label: "Áreas", icon: "/unicore/nav-areas.svg" },
  { id: "members", label: "Miembros", icon: "/unicore/nav-members.svg" },
  { id: "projects", label: "Proyectos", icon: "/unicore/nav-projects.svg" },
  { id: "tasks", label: "Tareas", icon: "/unicore/nav-tasks.svg" },
  {
    id: "integrations",
    label: "Integraciones",
    icon: "/unicore/nav-integrations.svg",
  },
  { id: "audit", label: "Auditoría", icon: "/unicore/nav-audit.svg" },
  { id: "profile", label: "Mi perfil", icon: "/unicore/nav-profile.svg" },
];

export function canSeeNavItem(item: View, role?: string): boolean {
  const normalizedRole = role?.trim().toLowerCase();
  const canManagePeople =
    normalizedRole === "presidencia" || normalizedRole === "directiva_de_area";

  return !["areas", "members", "audit"].includes(item) || canManagePeople;
}

export function fullName(member: Member): string {
  return `${member.firstNames} ${member.lastNames}`.trim();
}

export function getMemberAreaIds(member: Member): number[] {
  const ids = new Set<number>();
  if (typeof member.areaId === "number") ids.add(member.areaId);
  if (typeof member.area?.id === "number") ids.add(member.area.id);
  member.memberships?.forEach((membership) => {
    if (typeof membership.areaId === "number") ids.add(membership.areaId);
    if (typeof membership.area?.id === "number") ids.add(membership.area.id);
  });
  return [...ids];
}

export function getAreasPath(role: string): string {
  return role === "presidencia" ? "/areas?includeArchived=true" : "/areas";
}

function normalizeProjectList(
  payload: PaginatedProjects | Project[],
): Project[] {
  return Array.isArray(payload) ? payload : payload.data;
}

export async function getAllProjects(
  accessToken: string,
  signal?: AbortSignal,
): Promise<Project[]> {
  const firstPage = await getJson<PaginatedProjects | Project[]>(
    "/projects?page=1&limit=100",
    accessToken,
    { signal },
  );

  if (Array.isArray(firstPage)) return firstPage;

  const projects = [...firstPage.data];
  for (let page = 2; page <= firstPage.meta.lastPage; page += 1) {
    const payload = await getJson<PaginatedProjects | Project[]>(
      `/projects?page=${page}&limit=100`,
      accessToken,
      { signal },
    );
    projects.push(...normalizeProjectList(payload));
  }

  return projects;
}

export interface AreaNavigationResolution {
  targetView: "areas" | "area-detail" | "empty";
  targetAreaId: number | null;
}

export function resolveAreaNavigation(
  areas: Area[],
  role?: string,
  preferredAreaId?: number | null,
): AreaNavigationResolution {
  const isPresidencia = role?.trim().toLowerCase() === "presidencia";
  const activeAreas = areas.filter((area) => !area.isArchived);

  if (isPresidencia) {
    const validPreferredId =
      preferredAreaId && areas.some((a) => a.id === preferredAreaId)
        ? preferredAreaId
        : (areas[0]?.id ?? null);

    return {
      targetView: "areas",
      targetAreaId: validPreferredId,
    };
  }

  if (activeAreas.length === 0) {
    return {
      targetView: "empty",
      targetAreaId: null,
    };
  }

  if (activeAreas.length === 1) {
    return {
      targetView: "area-detail",
      targetAreaId: activeAreas[0].id,
    };
  }

  const validPreferredId =
    preferredAreaId && activeAreas.some((a) => a.id === preferredAreaId)
      ? preferredAreaId
      : activeAreas[0].id;

  return {
    targetView: "areas",
    targetAreaId: validPreferredId,
  };
}

export function filterVisibleProjectsForRole(
  projects: Project[],
  role?: string,
  memberAreaIds: number[] = [],
  memberId?: number,
): Project[] {
  const normalizedRole = role?.trim().toLowerCase();
  const activeProjects = (projects ?? []).filter(
    (p) => !p.isArchived && p.status === "active",
  );

  if (normalizedRole === "presidencia") {
    return activeProjects;
  }

  if (
    normalizedRole === "directiva_de_area" ||
    normalizedRole === "directiva"
  ) {
    return activeProjects.filter((p) => {
      const areaId = typeof p.areaId === "number" ? p.areaId : p.area?.id;
      return typeof areaId === "number" && memberAreaIds.includes(areaId);
    });
  }

  if (normalizedRole === "miembro" || normalizedRole === "member") {
    if (typeof memberId !== "number") return [];
    return activeProjects.filter((p) =>
      p.memberships?.some(
        (m) => m.memberId === memberId || m.member?.id === memberId,
      ),
    );
  }

  return activeProjects;
}
