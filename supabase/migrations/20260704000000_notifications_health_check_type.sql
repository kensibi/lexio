ALTER TABLE private.notifications
  DROP CONSTRAINT notifications_type_valid;

ALTER TABLE private.notifications
  ADD CONSTRAINT notifications_type_valid CHECK (
    type IN (
      'registration.successful',
      'password.reset',
      'evaluation.result',
      'health_check.report'
    )
  );
