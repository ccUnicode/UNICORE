export const UNI_STUDENT_CODE_PATTERN = /^[0-9]{8}[A-Z]$/;
export const UNI_STUDENT_CODE_ERROR =
  'El código UNI debe tener ocho números y una letra al final.';

export function normalizeUniStudentCode(value: string): string {
  return value.trim().toUpperCase();
}
