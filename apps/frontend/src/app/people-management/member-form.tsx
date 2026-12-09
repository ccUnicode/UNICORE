"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { authorizedJson } from "../../lib/auth-client";
import {
  UNI_STUDENT_CODE_ERROR,
  UNI_STUDENT_CODE_PATTERN,
} from "../../lib/uni-student-code";
import { TagInput } from "../components/tag-input";
import type {
  ManagedArea,
  ManagedMember,
  ManagedSkill,
} from "../people-management.types";
import {
  Feedback,
  fieldClass,
  labelClass,
  messageFrom,
  Modal,
  primaryButton,
  secondaryButton,
  statusLabels,
} from "./shared";

type MemberFormState = {
  institution: string;
  studentCode: string;
  firstNames: string;
  lastNames: string;
  major: string;
  birthDate: string;
  role: string;
  areaId: string;
  skills: string[];
  cycle: string;
};

export function MemberForm({
  member,
  areas,
  accessToken,
  initialAreaId,
  fixedAreaId,
  regularMemberOnly = false,
  onClose,
  onCloseAfterSaveFailure,
  onSaved,
}: {
  member?: ManagedMember;
  areas: ManagedArea[];
  accessToken: string;
  initialAreaId?: number;
  fixedAreaId?: number;
  regularMemberOnly?: boolean;
  onClose: () => void;
  onCloseAfterSaveFailure?: () => void;
  onSaved: (memberId: number) => Promise<void>;
}) {
  const initial: MemberFormState = {
    institution: member?.institution ?? "UNI",
    studentCode: member?.studentCode ?? "",
    firstNames: member?.firstNames ?? "",
    lastNames: member?.lastNames ?? "",
    major: member?.major ?? "",
    birthDate: member?.birthDate?.slice(0, 10) ?? "",
    role: regularMemberOnly ? "miembro" : (member?.role ?? "miembro"),
    areaId:
      fixedAreaId !== undefined
        ? String(fixedAreaId)
        : initialAreaId !== undefined
          ? String(initialAreaId)
          : member?.areaId
            ? String(member.areaId)
            : "",
    skills: member?.skills?.map((skill) => skill.name) ?? [],
    cycle: member?.cycle ? String(member.cycle) : "",
  };
  const [form, setForm] = useState(initial);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [created, setCreated] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const submissionStarted = useRef(false);
  const [skillSuggestions, setSkillSuggestions] = useState<string[]>(
    member?.skills?.map((skill) => skill.name) ?? [],
  );
  const activeAreas = areas.filter((area) => !area.isArchived);
  const isUni = form.institution.trim().toUpperCase() === "UNI";
  const set = (key: keyof MemberFormState, value: string) =>
    setForm((current) => ({ ...current, [key]: value }));
  useEffect(() => {
    let ignore = false;
    authorizedJson<ManagedSkill[]>("/skills", accessToken)
      .then((skills) => {
        if (!ignore) setSkillSuggestions(skills.map((skill) => skill.name));
      })
      .catch(() => {
        // Existing values remain available when suggestions cannot be loaded.
      });
    return () => {
      ignore = true;
    };
  }, [accessToken]);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submissionStarted.current) return;
    if (isUni && !UNI_STUDENT_CODE_PATTERN.test(form.studentCode.trim())) {
      setError(UNI_STUDENT_CODE_ERROR);
      return;
    }
    if (form.skills.length === 0) {
      setError("Agrega al menos una skill antes de guardar.");
      return;
    }
    submissionStarted.current = true;
    setSaving(true);
    setError("");
    try {
      const payload = {
        institution: form.institution.trim(),
        studentCode: isUni ? form.studentCode.trim() : null,
        firstNames: form.firstNames.trim(),
        lastNames: form.lastNames.trim(),
        major: form.major.trim(),
        birthDate: form.birthDate || undefined,
        skills: form.skills,
        cycle: form.cycle ? Number(form.cycle) : member ? null : undefined,
        ...(!member
          ? {
              role: form.role,
              ...(form.role !== "presidencia" && form.areaId
                ? { areaId: Number(form.areaId) }
                : {}),
            }
          : {}),
      };
      const saved = await authorizedJson<ManagedMember>(
        member ? `/members/${member.id}` : "/members",
        accessToken,
        { method: member ? "PATCH" : "POST", body: JSON.stringify(payload) },
      );
      setCreated(true);
      try {
        await onSaved(saved.id);
      } catch {
        setRefreshFailed(true);
        setError(
          member
            ? "El miembro se actualizó correctamente, pero no se pudo actualizar la vista. Cierra el formulario para volver a cargarla."
            : "El miembro se creó correctamente, pero no se pudo actualizar la vista. Cierra el formulario para volver a cargarla.",
        );
      }
    } catch (currentError) {
      submissionStarted.current = false;
      setError(messageFrom(currentError));
    } finally {
      setSaving(false);
    }
  };
  const close =
    refreshFailed && onCloseAfterSaveFailure
      ? onCloseAfterSaveFailure
      : onClose;
  return (
    <Modal
      title={member ? "Editar miembro" : "Añadir miembro"}
      onClose={close}
    >
      <form onSubmit={submit} className="grid gap-5">
        {error && <Feedback>{error}</Feedback>}
        <div className="grid gap-4 sm:grid-cols-2">
          <FormInput
            label="Nombres"
            required
            value={form.firstNames}
            onChange={(value) => set("firstNames", value)}
          />
          <FormInput
            label="Apellidos"
            required
            value={form.lastNames}
            onChange={(value) => set("lastNames", value)}
          />
          <FormInput
            label="Institución"
            required
            value={form.institution}
            onChange={(value) => set("institution", value)}
          />
          {isUni && (
            <FormInput
              label="Código UNI"
              required
              value={form.studentCode}
              onChange={(value) => set("studentCode", value)}
            />
          )}
          <FormInput
            label="Carrera"
            required
            value={form.major}
            onChange={(value) => set("major", value)}
          />
          <FormInput
            label="Fecha de nacimiento"
            required={!member}
            type="date"
            value={form.birthDate}
            onChange={(value) => set("birthDate", value)}
          />
          {!member && (
            <>
              <label className={labelClass}>
                Rol
                <select
                  value={form.role}
                  disabled={regularMemberOnly}
                  onChange={(event) => set("role", event.target.value)}
                  className={fieldClass}
                >
                  <option value="miembro">Miembro</option>
                  <option value="directiva_de_area">Directiva de área</option>
                  <option value="presidencia">Presidencia</option>
                </select>
              </label>
              <label className={labelClass}>
                Área
                <select
                  required={form.role === "directiva_de_area"}
                  value={form.areaId}
                  disabled={
                    form.role === "presidencia" || fixedAreaId !== undefined
                  }
                  onChange={(event) => set("areaId", event.target.value)}
                  className={fieldClass}
                >
                  <option value="">Sin área</option>
                  {activeAreas.map((area) => (
                    <option key={area.id} value={area.id}>
                      {area.name}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <FormInput
            label="Ciclo"
            type="number"
            min="1"
            max="12"
            value={form.cycle}
            onChange={(value) => set("cycle", value)}
          />
          <label className={labelClass}>
            Actividad
            <output className={`${fieldClass} cursor-not-allowed opacity-70`}>
              {statusLabels[member?.activityStatus ?? "inactive"] ?? "Inactivo"}
              {" · Calculado desde tareas activas"}
            </output>
          </label>
          <label className={labelClass}>
            Disponibilidad
            <output className={`${fieldClass} cursor-not-allowed opacity-70`}>
              {statusLabels[member?.availabilityStatus ?? "available"] ??
                "Disponible"}
              {" · Calculado desde asignaciones vigentes"}
            </output>
          </label>
          <div className="sm:col-span-2">
            <TagInput
              label="Skills"
              required
              maxLength={80}
              value={form.skills}
              suggestions={skillSuggestions}
              onChange={(skills) =>
                setForm((current) => ({ ...current, skills }))
              }
            />
          </div>
        </div>
        <div className="flex justify-end gap-3">
          <button type="button" className={secondaryButton} onClick={close}>
            Cancelar
          </button>
          <button disabled={saving || created} className={primaryButton}>
            {created
              ? member
                ? "Miembro actualizado"
                : "Miembro creado"
              : saving
                ? "Guardando..."
                : "Guardar miembro"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function FormInput({
  label,
  value,
  onChange,
  required,
  type = "text",
  min,
  max,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  type?: string;
  min?: string;
  max?: string;
}) {
  return (
    <label className={labelClass}>
      {label}
      <input
        required={required}
        type={type}
        min={min}
        max={max}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={fieldClass}
      />
    </label>
  );
}
