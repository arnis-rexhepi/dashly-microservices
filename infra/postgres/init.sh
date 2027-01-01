#!/bin/sh
# Creates one database and one login per service. Each login can only connect
# to its own database, so services cannot read each other's tables.
set -eu

create() {
  name="$1"
  password="$2"
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<SQL
CREATE ROLE ${name} LOGIN PASSWORD '${password}';
CREATE DATABASE ${name} OWNER ${name};
REVOKE CONNECT ON DATABASE ${name} FROM PUBLIC;
GRANT CONNECT ON DATABASE ${name} TO ${name};
SQL
}

create auth "${AUTH_DB_PASSWORD}"
create restaurant "${RESTAURANT_DB_PASSWORD}"
create orders "${ORDER_DB_PASSWORD}"
create payment "${PAYMENT_DB_PASSWORD}"
create delivery "${DELIVERY_DB_PASSWORD}"
create notification "${NOTIFICATION_DB_PASSWORD}"
