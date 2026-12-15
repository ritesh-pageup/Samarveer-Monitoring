-- TEST ONLY (scratch *_test database): the minimal slice of the Samarveer schema the monitoring schema touches.
-- Never run against the real database (these tables already exist there).
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE IF NOT EXISTS public.designations (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name VARCHAR(255) NOT NULL, is_active BOOLEAN NOT NULL DEFAULT true);
CREATE TABLE IF NOT EXISTS public.branches (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name VARCHAR(255) NOT NULL, code VARCHAR(50) NOT NULL DEFAULT 'X', is_active BOOLEAN NOT NULL DEFAULT true);
CREATE TABLE IF NOT EXISTS public.employees (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(255) NOT NULL,
  employee_no VARCHAR(30) NOT NULL UNIQUE,
  email VARCHAR(255),
  title VARCHAR(255),
  is_active BOOLEAN NOT NULL DEFAULT true,
  designation_id UUID REFERENCES public.designations(id),
  branch_id UUID REFERENCES public.branches(id)
);
