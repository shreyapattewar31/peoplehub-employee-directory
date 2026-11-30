import { useEffect, useRef, useState } from 'react';
import { activateEmployeeAccount, ApiError, getEmployeeActivation } from '../api.js';
import Icon from './Icon.jsx';
import TurnstileField from './TurnstileField.jsx';

export default function EmployeeActivationPage() {
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token') || '';
  const [activation, setActivation] = useState(null);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isComplete, setIsComplete] = useState(false);
  const turnstileRef = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    setIsLoading(true);
    getEmployeeActivation(token, { signal: controller.signal })
      .then((response) => setActivation(response.data))
      .catch((error) => {
        if (error.name !== 'AbortError') {
          setSubmitError(error.message || 'This activation link is invalid or expired.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false);
      });

    return () => controller.abort();
  }, [token]);

  const handleSubmit = async (event) => {
    event.preventDefault();
    const nextErrors = {};
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      nextErrors.password = 'Use at least 8 characters with a letter and a number.';
    }
    if (password !== confirmPassword) nextErrors.confirmPassword = 'Passwords do not match.';
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    setIsSubmitting(true);
    setSubmitError('');
    setErrors((current) => ({ ...current, captcha: '' }));
    try {
      const turnstile = turnstileRef.current?.getValue() || {};
      if (!turnstile['cf-turnstile-response']) {
        setErrors((current) => ({ ...current, captcha: 'Complete the security check before continuing.' }));
        return;
      }
      await activateEmployeeAccount(token, { password, confirmPassword, ...turnstile });
      setIsComplete(true);
    } catch (error) {
      if (error instanceof ApiError) {
        setErrors(error.errors);
        turnstileRef.current?.refresh();
      }
      setSubmitError(error.message || 'Your employee account could not be created.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="auth-page">
      <section className="auth-showcase" aria-label="PeopleHub employee account activation">
        <div className="auth-brand"><span className="brand-mark"><Icon name="users" size={21} /></span><span>PeopleHub</span><span className="portal-badge">Portal</span></div>
        <div className="auth-showcase-content">
          <p className="auth-eyebrow">Employee access</p>
          <h1>Your onboarding is approved.</h1>
          <p className="auth-showcase-description">Create your private sign-in password to access your attendance and leave dashboard.</p>
        </div>
        <p className="auth-showcase-footer">PeopleHub · Employee Portal</p>
      </section>

      <main className="auth-panel">
        <div className="auth-mobile-brand"><span className="brand-mark"><Icon name="users" size={19} /></span><span>PeopleHub</span></div>
        <div className="auth-card">
          {isComplete ? (
            <div className="onboarding-success" role="status">
              <span className="onboarding-success-icon"><Icon name="check" size={28} /></span>
              <p className="auth-eyebrow">Account created</p>
              <h2>You are ready to sign in</h2>
              <p className="auth-intro">Use {activation?.email || 'your approved email'} and your new password on the employee sign-in page.</p>
              <a className="button button-primary onboarding-signin-link" href="/employee/login?activated=1">Go to employee sign in</a>
            </div>
          ) : isLoading ? (
            <div className="onboarding-loading" role="status"><span className="spinner" aria-hidden="true" />Checking your activation link…</div>
          ) : (
            <>
              <p className="auth-eyebrow">Create employee account</p>
              <h2>Set your password</h2>
              <p className="auth-intro">{activation ? `Create the sign-in for ${activation.name} (${activation.email}).` : 'Use the secure activation link sent after administrator approval.'}</p>
              {submitError && <div className="alert alert-error auth-submit-error" role="alert"><Icon name="alert" size={18} /><span>{submitError}</span></div>}
              {activation && (
                <form className="auth-form" onSubmit={handleSubmit} noValidate>
                  <div className="auth-field">
                    <label htmlFor="activation-password">Password</label>
                    <div className="auth-input-wrap">
                      <Icon name="lock" size={18} />
                      <input id="activation-password" type={showPassword ? 'text' : 'password'} value={password} onChange={(event) => { setPassword(event.target.value); setErrors((current) => ({ ...current, password: '' })); }} maxLength={72} autoComplete="new-password" disabled={isSubmitting} />
                      <button type="button" className="auth-password-toggle" onClick={() => setShowPassword((current) => !current)} aria-label={showPassword ? 'Hide password' : 'Show password'} disabled={isSubmitting}><Icon name={showPassword ? 'eyeOff' : 'eye'} size={18} /></button>
                    </div>
                    {errors.password ? <p className="field-error">{errors.password}</p> : <p className="field-help">Use 8 or more characters with a letter and a number.</p>}
                  </div>
                  <div className="auth-field">
                    <label htmlFor="activation-confirm-password">Confirm password</label>
                    <input id="activation-confirm-password" type={showPassword ? 'text' : 'password'} value={confirmPassword} onChange={(event) => { setConfirmPassword(event.target.value); setErrors((current) => ({ ...current, confirmPassword: '' })); }} maxLength={72} autoComplete="new-password" disabled={isSubmitting} />
                    {errors.confirmPassword && <p className="field-error">{errors.confirmPassword}</p>}
                  </div>
                  <TurnstileField ref={turnstileRef} error={errors.captcha} disabled={isSubmitting} onErrorClear={() => setErrors((current) => ({ ...current, captcha: '' }))} />
                  <button type="submit" className="button button-primary auth-submit" disabled={isSubmitting}>{isSubmitting ? <span className="spinner" aria-hidden="true" /> : <Icon name="check" size={18} />}{isSubmitting ? 'Creating account…' : 'Create employee account'}</button>
                </form>
              )}
              {!activation && <a className="button button-secondary onboarding-signin-link" href="/employee/login">Back to employee sign in</a>}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
