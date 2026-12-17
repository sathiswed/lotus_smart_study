"""Provision a Super Admin interactively from the backend environment."""

import argparse
import asyncio
import getpass
import re
import warnings

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from app.database import SessionLocal, engine
from app.enums import Role, UserStatus
from app.models import StudentProfile, User
from app.security import hash_password, normalize_login


async def create_super_admin(name: str, email: str, password: str) -> None:
    async with SessionLocal() as db:
        existing_login = await db.scalar(
            select(User.id).where(func.lower(User.login_identifier) == email).limit(1)
        )
        existing_student_email = await db.scalar(
            select(StudentProfile.user_id)
            .where(func.lower(StudentProfile.email) == email)
            .limit(1)
        )
        if existing_login is not None or existing_student_email is not None:
            raise SystemExit("Email is already in use. Existing accounts were left unchanged.")

        db.add(User(
            name=name,
            login_identifier=email,
            password_hash=hash_password(password),
            role=Role.SUPER_ADMIN,
            status=UserStatus.ACTIVE,
            must_change_password=False,
        ))
        try:
            await db.commit()
        except IntegrityError:
            await db.rollback()
            raise SystemExit("Account could not be created because of a database constraint.") from None


async def provision(name: str, email: str, password: str) -> None:
    try:
        await create_super_admin(name, email, password)
    finally:
        await engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args()
    try:
        name = " ".join(input("Full name: ").split())
        email = normalize_login(input("Login email: "))
        if not 1 <= len(name) <= 200:
            parser.error("Name must be 1 to 200 characters.")
        if len(email) > 320 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
            parser.error("Enter a valid login email of at most 320 characters.")
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            password = getpass.getpass("Password: ")
            confirmation = getpass.getpass("Confirm password: ")
    except getpass.GetPassWarning:
        raise SystemExit("Use a terminal that can hide password input.") from None
    except (EOFError, KeyboardInterrupt):
        raise SystemExit("Account creation cancelled.") from None

    if not 16 <= len(password) <= 256 or not password.strip() or "\x00" in password:
        parser.error("Use a password of 16 to 256 characters containing visible characters.")
    if password != confirmation:
        parser.error("Passwords do not match.")

    try:
        asyncio.run(provision(name, email, password))
    except SQLAlchemyError:
        raise SystemExit("Account creation failed. Check the database connection and migration 0008.") from None
    print("Super Admin account created.")


if __name__ == "__main__":
    main()
