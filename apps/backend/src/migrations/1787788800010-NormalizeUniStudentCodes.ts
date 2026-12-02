import { MigrationInterface, QueryRunner } from 'typeorm';

export class NormalizeUniStudentCodes1787788800010 implements MigrationInterface {
  name = 'NormalizeUniStudentCodes1787788800010';

  async up(queryRunner: QueryRunner): Promise<void> {
    const trimmedCode =
      "regexp_replace(student_code, '^[[:space:]]+|[[:space:]]+$', '', 'g')";
    const normalizedCode = `upper(${trimmedCode} COLLATE "C")`;

    await queryRunner.query('LOCK TABLE members IN SHARE ROW EXCLUSIVE MODE');
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM members
          WHERE institution = 'UNI'
            AND (student_code IS NULL OR ${trimmedCode} COLLATE "C" !~ '^[0-9]{8}[A-Za-z]$')
        ) THEN
          RAISE EXCEPTION 'Corrige los códigos UNI inválidos o faltantes antes de continuar';
        END IF;

        IF EXISTS (
          SELECT 1 FROM members
          WHERE institution <> 'UNI' AND student_code IS NOT NULL
        ) THEN
          RAISE EXCEPTION 'Revisa los códigos registrados para miembros externos antes de continuar';
        END IF;

        IF EXISTS (
          SELECT ${normalizedCode} FROM members
          WHERE institution = 'UNI'
          GROUP BY 1
          HAVING count(*) > 1
        ) THEN
          RAISE EXCEPTION 'Resuelve los códigos UNI duplicados al normalizar antes de continuar';
        END IF;
      END $$;
    `);

    await queryRunner.query(`
      UPDATE members
      SET student_code = ${normalizedCode}
      WHERE institution = 'UNI' AND student_code <> ${normalizedCode};

      ALTER TABLE members
      DROP CONSTRAINT IF EXISTS chk_members_uni_student_code,
      ADD CONSTRAINT chk_members_uni_student_code CHECK (
        (institution = 'UNI' AND student_code IS NOT NULL
          AND student_code COLLATE "C" ~ '^[0-9]{8}[A-Z]$')
        OR (institution <> 'UNI' AND student_code IS NULL)
      );
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE members DROP CONSTRAINT chk_members_uni_student_code',
    );
  }
}
