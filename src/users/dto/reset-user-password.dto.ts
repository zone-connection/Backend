import { IsOptional, IsString, Matches, MaxLength, ValidateIf } from 'class-validator';
import {
  PASSWORD_REGEX,
  PASSWORD_RULE_MESSAGE,
} from '../../config/security.constants';
import { TrimPassword } from '../../common/utils/password-plain';

/** Admin redefine a senha de um usuário. Se `password` for omitida,
 * o backend gera uma senha temporária forte e a retorna na resposta. */
export class ResetUserPasswordDto {
  @IsOptional()
  @ValidateIf((_, v) => v !== undefined && v !== null && v !== '')
  @TrimPassword()
  @IsString()
  @MaxLength(72, { message: 'A senha deve ter no máximo 72 caracteres.' })
  @Matches(PASSWORD_REGEX, { message: PASSWORD_RULE_MESSAGE })
  password?: string;
}
