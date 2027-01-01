'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { useSession } from '@/components/providers/session-provider';
import { Button } from '@/components/ui/button';
import { Field, describedBy } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { errorMessage, isApiError } from '@/lib/api/errors';
import { homeAfterSignIn } from '@/lib/auth/roles';
import { useRuntimeConfig } from '@/lib/config/runtime-context';
import { applyFieldErrors } from '@/lib/forms';
import { PasswordInput } from './password-input';
import { Alert } from '@/components/ui/alert';

const schema = z.object({
  email: z.email('Enter a valid email address.'),
  password: z.string().min(1, 'Enter your password.'),
});

type LoginValues = z.infer<typeof schema>;

/** Demo accounts from seed/demo-data.json, one per role. */
const DEMO_ACCOUNTS = [
  { label: 'Customer', detail: 'Arta orders dinner', email: 'customer@dashly.test' },
  {
    label: 'Restaurant',
    detail: 'Qebaptore te Sheshi',
    email: 'qebaptore-te-sheshi@partners.dashly.test',
  },
  { label: 'Courier', detail: 'Fisnik, you do the riding', email: 'courier11@dashly.test' },
  { label: 'Operations', detail: 'Admin console', email: 'admin@dashly.test' },
];
const DEMO_PASSWORD = 'dashly-demo-2026';

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { signIn } = useSession();
  const { demoMode } = useRuntimeConfig();
  const [formError, setFormError] = useState<string | null>(null);
  const [demoLoading, setDemoLoading] = useState<string | null>(null);

  const { register, handleSubmit, setError, formState } = useForm<LoginValues>({
    resolver: zodResolver(schema),
    defaultValues: { email: '', password: '' },
  });

  const run = async ({ email, password }: LoginValues) => {
    setFormError(null);
    try {
      const user = await signIn(email, password);
      router.replace(homeAfterSignIn(user.role, searchParams.get('next')));
    } catch (error) {
      if (isApiError(error) && error.code === 'invalid_credentials') {
        setFormError('That email and password do not match an account.');
      } else if (!applyFieldErrors(error, setError, {}, ['email', 'password'])) {
        setFormError(errorMessage(error));
      }
    }
  };

  const signInAsDemo = async (email: string) => {
    setDemoLoading(email);
    await run({ email, password: DEMO_PASSWORD });
    setDemoLoading(null);
  };

  return (
    <div>
      <h1 className="text-3xl font-bold">Welcome back</h1>
      <p className="mt-2 text-sm text-ink-muted">
        Sign in to order, run your kitchen or pick up deliveries.
      </p>

      <form
        onSubmit={(event) => void handleSubmit(run)(event)}
        noValidate
        className="mt-8 space-y-5"
      >
        {formError ? <Alert>{formError}</Alert> : null}
        <Field label="Email" htmlFor="email" error={formState.errors.email?.message}>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            {...register('email')}
            {...describedBy('email', formState.errors.email?.message)}
          />
        </Field>
        <Field label="Password" htmlFor="password" error={formState.errors.password?.message}>
          <PasswordInput
            id="password"
            autoComplete="current-password"
            {...register('password')}
            {...describedBy('password', formState.errors.password?.message)}
          />
        </Field>
        <Button type="submit" className="w-full" loading={formState.isSubmitting && !demoLoading}>
          Sign in
        </Button>
      </form>

      <p className="mt-6 text-sm text-ink-muted">
        New to Dashly?{' '}
        <Link
          href={`/signup${searchParams.get('next') ? `?next=${encodeURIComponent(searchParams.get('next')!)}` : ''}`}
          className="font-semibold text-brand-ink underline-offset-4 hover:underline"
        >
          Create an account
        </Link>
      </p>

      {demoMode ? (
        <section aria-labelledby="demo-heading" className="mt-10 border-t border-hairline pt-6">
          <h2 id="demo-heading" className="text-sm font-semibold">
            Try a demo account
          </h2>
          <p className="mt-0.5 text-xs text-ink-muted">One click, no password needed.</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {DEMO_ACCOUNTS.map((account) => (
              <button
                key={account.email}
                type="button"
                disabled={demoLoading !== null}
                onClick={() => void signInAsDemo(account.email)}
                className="rounded-input border border-hairline-strong bg-surface px-3.5 py-3 text-left transition-[border-color,background-color] duration-150 hover:border-ink hover:bg-sunken/60 disabled:opacity-60"
              >
                <span className="block text-sm font-semibold">
                  {demoLoading === account.email ? 'Signing in…' : account.label}
                </span>
                <span className="block truncate text-xs text-ink-muted">{account.detail}</span>
              </button>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
