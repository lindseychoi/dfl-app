import { checkNewUser, checkPassword, MIN_PASSWORD_LENGTH } from './user.service';

describe('checkNewUser', () => {
  it('accepts a good account and stores the email lowercased and trimmed', () => {
    expect(checkNewUser('  Des@Example.com ', 'long enough', 'user')).toEqual({
      email: 'des@example.com',
      password: 'long enough',
      role: 'user',
    });
  });

  it.each([
    ['not-an-email', 'long enough', 'user', 'Enter a valid email address'],
    ['a@b', 'long enough', 'user', 'Enter a valid email address'],
    [42, 'long enough', 'user', 'Enter a valid email address'],
    ['des@example.com', 'short', 'user', `Passwords need at least ${MIN_PASSWORD_LENGTH} characters`],
    ['des@example.com', 'long enough', 'owner', 'Role must be user or admin'],
  ])('refuses %p / %p / %p', (email, password, role, message) => {
    expect(() => checkNewUser(email, password, role)).toThrow(message);
  });
});

describe('checkPassword', () => {
  it(`needs at least ${MIN_PASSWORD_LENGTH} characters`, () => {
    expect(() => checkPassword('x'.repeat(MIN_PASSWORD_LENGTH - 1))).toThrow();
    expect(checkPassword('x'.repeat(MIN_PASSWORD_LENGTH))).toBe('x'.repeat(MIN_PASSWORD_LENGTH));
    expect(() => checkPassword(undefined)).toThrow();
  });
});
