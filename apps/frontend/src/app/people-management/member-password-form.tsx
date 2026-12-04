"use client";

import { type FormEvent, useRef, useState } from "react";
import { authorizedJson } from "../../lib/auth-client";
import type { ManagedMember } from "../people-management.types";
import {
  Feedback,
  fieldClass,
  labelClass,
  memberName,
  messageFrom,
  Modal,
  primaryButton,
  secondaryButton,
} from "./shared";

export function validateMemberPassword(
  password: string,
  confirmation: string,
): string | null {
  if (Array.from(password).length < 12) {
    return "La contraseña debe tener al menos 12 caracteres.";
  }
  if (password.length > 128) {
    return "La contraseña no puede superar los 128 caracteres.";
  }
  if (password !== confirmation) return "Las contraseñas no coinciden.";
  return null;
}

export function MemberPasswordForm({
  member,
  accessToken,
  onClose,
  onSaved,
}: {
  member: ManagedMember;
  accessToken: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const submissionStarted = useRef(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submissionStarted.current) return;

    const validationError = validateMemberPassword(password, confirmation);
    if (validationError) {
      setError(validationError);
      return;
    }

    submissionStarted.current = true;
    setSaving(true);
    setError("");
    try {
      await authorizedJson<void>(
        `/auth/members/${member.id}/password`,
        accessToken,
        { method: "PUT", body: JSON.stringify({ password }) },
      );
    } catch (currentError) {
      setError(messageFrom(currentError));
      return;
    } finally {
      submissionStarted.current = false;
      setSaving(false);
    }

    setPassword("");
    setConfirmation("");
    onSaved();
  };

  const close = () => {
    if (!submissionStarted.current) onClose();
  };

  return (
    <Modal title={`Asignar contraseña a ${memberName(member)}`} onClose={close}>
      <form className="grid gap-4" onSubmit={submit}>
        <p className="text-sm text-white/70">Entre 12 y 128 caracteres.</p>
        <label className={labelClass}>
          Nueva contraseña
          <input
            type="password"
            autoComplete="new-password"
            className={fieldClass}
            value={password}
            disabled={saving}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <label className={labelClass}>
          Confirmar contraseña
          <input
            type="password"
            autoComplete="new-password"
            className={fieldClass}
            value={confirmation}
            disabled={saving}
            onChange={(event) => setConfirmation(event.target.value)}
          />
        </label>
        {error && (
          <div role="alert">
            <Feedback>{error}</Feedback>
          </div>
        )}
        <div className="flex justify-end gap-3">
          <button
            type="button"
            className={secondaryButton}
            onClick={close}
            disabled={saving}
          >
            Cancelar
          </button>
          <button type="submit" className={primaryButton} disabled={saving}>
            {saving ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
