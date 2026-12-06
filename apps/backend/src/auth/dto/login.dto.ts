import { Transform } from 'class-transformer';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import {
  normalizeUniStudentCode,
  UNI_STUDENT_CODE_ERROR,
  UNI_STUDENT_CODE_PATTERN,
} from '../../members/uni-student-code';

export class LoginDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizeUniStudentCode(value) : value,
  )
  @Matches(UNI_STUDENT_CODE_PATTERN, { message: UNI_STUDENT_CODE_ERROR })
  studentCode: string;

  @IsString()
  @MinLength(12)
  @MaxLength(128)
  password: string;
}
