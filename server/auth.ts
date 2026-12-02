import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import sql from 'mssql';
import { getPool } from './db.js';
import { loginSchema, registerSchema, validationMessage } from './validation.js';
import { LOCK_MS, LoginGuard, lockedMessage } from './loginGuard.js';

export const authRouter = Router();

const loginGuard = new LoginGuard();

function signToken(userId: number, email: string): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET is not set');
  return jwt.sign({ sub: String(userId), email }, secret, { expiresIn: '7d' });
}

authRouter.post('/register', async (req, res) => {
  const parsed = registerSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: validationMessage(parsed.error) });
    return;
  }
  const { email: normalizedEmail, password } = parsed.data;

  try {
    const passwordHash = await bcrypt.hash(password, 10);
    const pool = await getPool();
    const result = await pool
      .request()
      .input('email', sql.NVarChar(255), normalizedEmail)
      .input('hash', sql.NVarChar(255), passwordHash)
      .query(
        'INSERT INTO users (email, password_hash) OUTPUT INSERTED.id VALUES (@email, @hash)'
      );
    const userId: number = result.recordset[0].id;
    res.status(201).json({ token: signToken(userId, normalizedEmail) });
  } catch (err) {
    // SQL Server error numbers 2627 / 2601 mean the email already exists
    const code = (err as { number?: number }).number;
    if (code === 2627 || code === 2601) {
      res.status(409).json({ error: 'Email is already registered' });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'Registration failed' });
  }
});

authRouter.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: validationMessage(parsed.error) });
    return;
  }
  const { email: normalizedEmail, password } = parsed.data;

  // A locked account is refused before the password is even checked.
  const lockedFor = loginGuard.lockedFor(normalizedEmail, Date.now());
  if (lockedFor > 0) {
    res.set('Retry-After', String(Math.ceil(lockedFor / 1000)));
    res.status(429).json({ error: lockedMessage(lockedFor) });
    return;
  }

  try {
    const pool = await getPool();
    const result = await pool
      .request()
      .input('email', sql.NVarChar(255), normalizedEmail)
      .query('SELECT id, password_hash FROM users WHERE email = @email');

    const user = result.recordset[0];
    const passwordOk = user
      ? await bcrypt.compare(password, user.password_hash)
      : false;

    if (!user || !passwordOk) {
      const left = loginGuard.recordFailure(normalizedEmail, Date.now());
      if (left === 0) {
        res.set('Retry-After', String(LOCK_MS / 1000));
        res.status(429).json({ error: lockedMessage(LOCK_MS) });
        return;
      }
      // Warn only when the lock is close.
      const warning =
        left <= 2 ? ` ${left} more ${left === 1 ? 'try' : 'tries'} before this account is locked for 15 minutes.` : '';
      res.status(401).json({ error: `Invalid email or password.${warning}` });
      return;
    }

    loginGuard.recordSuccess(normalizedEmail);
    res.json({ token: signToken(user.id, normalizedEmail) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Login failed' });
  }
});