import 'reflect-metadata';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import * as bcrypt from 'bcryptjs';
import { LoginDto } from '../../auth/dto/login.dto';
import { ResetUserPasswordDto } from '../../users/dto/reset-user-password.dto';
import { normalizePasswordPlain } from './password-plain';

const transform = { enableImplicitConversion: true };

describe('senha definida no lugar da gerada', () => {
  it('grava o texto escolhido, inclusive quando parece número', () => {
    const dto = plainToInstance(
      ResetUserPasswordDto,
      { password: 12345678 },
      transform,
    );
    assert.equal(dto.password, '12345678');
    assert.equal(normalizePasswordPlain(dto.password), '12345678');
  });

  it('aceita a senha escolhida e descarta espaço em branco', async () => {
    const dto = plainToInstance(
      ResetUserPasswordDto,
      { password: '  Palace1a  ' },
      transform,
    );
    const errors = await validate(dto);
    assert.equal(errors.length, 0);
    assert.equal(dto.password, 'Palace1a');

    const chosen = normalizePasswordPlain(dto.password);
    const temporaryPassword = chosen ? undefined : 'GERADA';
    const finalPassword = chosen ?? temporaryPassword;
    assert.equal(finalPassword, 'Palace1a');
  });

  it('campo vazio continua gerando senha aleatória', () => {
    const dto = plainToInstance(ResetUserPasswordDto, { password: '   ' }, transform);
    const chosen = normalizePasswordPlain(dto.password);
    const temporaryPassword = chosen ? undefined : 'GERADA';
    assert.equal(chosen ?? temporaryPassword, 'GERADA');
  });

  it('o login compara o mesmo texto que foi gravado', async () => {
    const defined = plainToInstance(
      ResetUserPasswordDto,
      { password: '  Palace1a  ' },
      transform,
    );
    const login = plainToInstance(
      LoginDto,
      { email: 'admin@imob.com', password: '  Palace1a  ' },
      transform,
    );
    const hash = bcrypt.hashSync(defined.password!, 4);
    assert.equal(bcrypt.compareSync(login.password, hash), true);
    assert.equal(bcrypt.compareSync('GERADA', hash), false);
  });
});
