export const UNI_STUDENT_CODE_PATTERN = /^[0-9]{8}[A-Za-z]$/;
export const UNI_STUDENT_CODE_ERROR =
  'El código UNI debe tener ocho números y una letra al final.';

export function normalizeUniStudentCode(value: string): string | null {
  const code = value.trim();
  return UNI_STUDENT_CODE_PATTERN.test(code) ? code.toUpperCase() : null;
}
