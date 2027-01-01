'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Bike, ChefHat, UtensilsCrossed } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { useSession } from '@/components/providers/session-provider';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, describedBy } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { RadioCards, type RadioCardOption } from '@/components/ui/radio-cards';
import { errorMessage, isApiError } from '@/lib/api/errors';
import { homeAfterSignIn } from '@/lib/auth/roles';
import { applyFieldErrors } from '@/lib/forms';
import { PasswordInput } from './password-input';

const ROLES = ['customer', 'courier', 'restaurant'] as const;
type SignupRole = (typeof ROLES)[number];

const schema = z.object({
  role: z.enum(ROLES),
  name: z.string().trim().min(2, 'Tell us your name.').max(80, 'Keep it under 80 characters.'),
  email: z.email('Enter a valid email address.'),
  password: z
    .string()
    .min(10, 'Use at least 10 characters.')
    .max(200, 'That is a very long password; keep it under 200 characters.'),
});

type SignupValues = z.infer<typeof schema>;

const ROLE_OPTIONS: RadioCardOption<SignupRole>[] = [
  {
    value: 'customer',
    title: 'Order food',
    detail: 'Browse Prishtina kitchens',
    icon: UtensilsCrossed,
  },
  { value: 'courier', title: 'Deliver with Dashly', detail: 'Ride when it suits you', icon: Bike },
  { value: 'restaurant', title: 'Add my restaurant', detail: 'Take orders online', icon: ChefHat },
];

export function SignupForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { register: registerAccount } = useSession();
  const [formError, setFormError] = useState<string | null>(null);
  const requested = searchParams.get('as');
  const initialRole: SignupRole = ROLES.includes(requested as SignupRole)
    ? (requested as SignupRole)
    : 'customer';

  const { register, control, handleSubmit, setError, formState } = useForm<SignupValues>({
    resolver: zodResolver(schema),
    defaultValues: { role: initialRole, name: '', email: '', password: '' },
  });

  const submit = async (values: SignupValues) => {
    setFormError(null);
    try {
      const user = await registerAccount(values);
      toast.success(`Welcome to Dashly, ${user.name.split(' ')[0]}.`);
      router.replace(homeAfterSignIn(user.role, searchParams.get('next')));
    } catch (error) {
      if (isApiError(error) && error.code === 'email_taken') {
        setError('email', {
          message: 'An account with this email already exists. Try signing in.',
        });
      } else if (!applyFieldErrors(error, setError, {}, ['name', 'email', 'password', 'role'])) {
        setFormError(errorMessage(error));
      }
    }
  };

  return (
    <div>
      <h1 className="text-3xl font-bold">Join Dashly</h1>
      <p className="mt-2 text-sm text-ink-muted">
        One account, whichever side of the order you are on.
      </p>

      <form
        onSubmit={(event) => void handleSubmit(submit)(event)}
        noValidate
        className="mt-8 space-y-5"
      >
        {formError ? <Alert>{formError}</Alert> : null}

        <div className="space-y-2">
          <p aria-hidden="true" className="text-sm font-semibold">
            I want to
          </p>
          <Controller
            control={control}
            name="role"
            render={({ field }) => (
              <RadioCards
                label="I want to"
                value={field.value}
                onValueChange={field.onChange}
                options={ROLE_OPTIONS}
              />
            )}
          />
        </div>

        <Field label="Full name" htmlFor="name" error={formState.errors.name?.message}>
          <Input
            id="name"
            autoComplete="name"
            {...register('name')}
            {...describedBy('name', formState.errors.name?.message)}
          />
        </Field>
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
        <Field
          label="Password"
          htmlFor="password"
          error={formState.errors.password?.message}
          hint="At least 10 characters. A short sentence works well."
        >
          <PasswordInput
            id="password"
            autoComplete="new-password"
            {...register('password')}
            {...describedBy('password', formState.errors.password?.message, true)}
          />
        </Field>
        <Button type="submit" className="w-full" loading={formState.isSubmitting}>
          Create account
        </Button>
      </form>

      <p className="mt-6 text-sm text-ink-muted">
        Already have an account?{' '}
        <Link
          href="/login"
          className="font-semibold text-brand-ink underline-offset-4 hover:underline"
        >
          Sign in
        </Link>
      </p>
    </div>
  );
}
