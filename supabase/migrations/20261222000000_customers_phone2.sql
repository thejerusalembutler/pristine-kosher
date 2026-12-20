-- Add an optional second phone number to customers (e.g. cell + home).
-- Lets staff save one person with two numbers; used by the "+ Add customer" form.
alter table customers add column if not exists phone2 text;
