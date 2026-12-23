"""Idempotent seed data: sync counter, default categories/stores, dev users."""

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from shoppy.config import Settings
from shoppy.db import Database
from shoppy.models import Category, Meta, Store, User
from shoppy.sync.seq import next_seq

SEED_NS = uuid.UUID("6f0c1a52-3b7e-4c59-9a1d-2f4e8b7c0d11")


def seed_id(kind: str, key: str) -> str:
    """Stable ids so every client agrees on the global defaults."""
    return str(uuid.uuid5(SEED_NS, f"{kind}:{key}"))


# key, name_de, name_en, lucide icon, color
CATEGORIES = [
    ("obst_gemuese", "Obst & Gemüse", "Fruit & Vegetables", "apple", "#2e7d32"),
    ("brot_backwaren", "Brot & Backwaren", "Bread & Bakery", "croissant", "#8d6e63"),
    ("milch_kaese", "Milchprodukte & Käse", "Dairy & Cheese", "milk", "#1976d2"),
    ("fleisch_fisch", "Fleisch, Wurst & Fisch", "Meat & Fish", "drumstick", "#c2185b"),
    ("tiefkuehl", "Tiefkühl", "Frozen", "snowflake", "#00838f"),
    ("konserven", "Konserven & Fertiggerichte", "Canned & Ready Meals", "soup", "#6a7f1d"),
    ("nudeln_reis", "Nudeln, Reis & Getreide", "Pasta, Rice & Grains", "wheat", "#b8860b"),
    ("backzutaten", "Backzutaten", "Baking", "cake-slice", "#ad6800"),
    ("gewuerze_saucen", "Gewürze, Öle & Saucen", "Spices, Oils & Sauces", "flame", "#d84315"),
    ("fruehstueck", "Frühstück & Aufstriche", "Breakfast & Spreads", "egg-fried", "#7b5ea7"),
    ("suesses_snacks", "Süßes & Snacks", "Sweets & Snacks", "candy", "#8e24aa"),
    ("getraenke", "Getränke", "Drinks", "cup-soda", "#b8860b"),
    ("alkohol", "Alkohol", "Alcohol", "wine", "#6d1b3a"),
    ("kaffee_tee", "Kaffee & Tee", "Coffee & Tea", "coffee", "#5d4037"),
    ("drogerie", "Drogerie & Kosmetik", "Toiletries", "spray-can", "#00796b"),
    ("haushalt", "Haushalt & Reinigung", "Household", "house", "#546e7a"),
    ("baby", "Baby", "Baby", "baby", "#e57399"),
    ("tierbedarf", "Tierbedarf", "Pets", "paw-print", "#6d4c41"),
    ("gesundheit", "Gesundheit", "Health", "pill", "#c62828"),
    ("sonstiges", "Sonstiges", "Other", "ellipsis", "#757575"),
]

# slug, name, monogram, bg, fg  (approximate brand colors; users can edit them)
STORES = [
    ("rewe", "REWE", "R", "#cc071e", "#ffffff"),
    ("edeka", "EDEKA", "E", "#005ca9", "#ffe500"),
    ("denns", "denn's Biomarkt", "d", "#7ab51d", "#ffffff"),
    ("rossmann", "Rossmann", "R", "#c3002f", "#ffffff"),
    ("dm", "dm", "dm", "#ffffff", "#e30613"),
    ("aldi", "ALDI", "A", "#00005f", "#ffffff"),
]

DEV_USERS = [
    ("anna", "Anna", "#e91e63"),
    ("ben", "Ben", "#2196f3"),
]


def dev_user_id(username: str) -> str:
    return seed_id("devuser", username)


async def _ensure_meta(s: AsyncSession) -> None:
    if await s.get(Meta, "sync_seq") is None:
        s.add(Meta(key="sync_seq", value=0))
        await s.flush()


async def _ensure_defaults(s: AsyncSession) -> None:
    have_cat = set((await s.scalars(select(Category.id).where(Category.list_id.is_(None)))).all())
    missing_cat = [
        (i, c) for i, c in enumerate(CATEGORIES) if seed_id("category", c[0]) not in have_cat
    ]
    have_store = set((await s.scalars(select(Store.id).where(Store.list_id.is_(None)))).all())
    missing_store = [
        (i, st) for i, st in enumerate(STORES) if seed_id("store", st[0]) not in have_store
    ]
    if not missing_cat and not missing_store:
        return
    seq = await next_seq(s)
    for i, (key, de, en, icon, color) in missing_cat:
        s.add(
            Category(
                id=seed_id("category", key), key=key, name_de=de, name_en=en,
                icon=icon, color=color, sort_order=i, seq=seq,
            )
        )  # fmt: skip
    for i, (slug, name, mono, bg, fg) in missing_store:
        s.add(
            Store(
                id=seed_id("store", slug), slug=slug, name=name, monogram=mono,
                bg_color=bg, fg_color=fg, sort_order=i, seq=seq,
            )
        )  # fmt: skip


async def _ensure_dev_users(s: AsyncSession) -> None:
    for username, display, color in DEV_USERS:
        uid = dev_user_id(username)
        if await s.get(User, uid) is None:
            s.add(
                User(
                    id=uid, oidc_sub=f"dev:{username}", username=username,
                    display_name=display, avatar_color=color,
                )
            )  # fmt: skip


async def seed(db: Database, settings: Settings) -> None:
    async with db.write_lock, db.sessionmaker() as s, s.begin():
        await _ensure_meta(s)
        await _ensure_defaults(s)
        if settings.auth_mode == "dev":
            await _ensure_dev_users(s)
