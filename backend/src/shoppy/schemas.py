"""Pydantic DTOs for the op protocol (docs/PLAN.md section 4)."""

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

Id = Annotated[str, Field(min_length=1, max_length=64)]
Name = Annotated[str, Field(min_length=1, max_length=200)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ListIn(Strict):
    id: Id
    name: Name
    icon: str | None = None
    color: str | None = None


class ListFields(Strict):
    name: Name | None = None
    icon: str | None = None
    color: str | None = None


class ItemIn(Strict):
    id: Id
    list_id: Id
    name: Name
    quantity: str | None = Field(None, max_length=50)
    brand: str | None = Field(None, max_length=100)
    store_id: Id | None = None
    note: str | None = None
    category_id: Id | None = None


class ItemFields(Strict):
    """Only fields that are *named* are touched (model_fields_set); null clears a field."""

    name: Name | None = None
    quantity: str | None = Field(None, max_length=50)
    brand: str | None = Field(None, max_length=100)
    store_id: Id | None = None
    note: str | None = None
    category_id: Id | None = None


class OverrideIn(Strict):
    quantity: str | None = Field(None, max_length=50)
    brand: str | None = Field(None, max_length=100)
    store_id: Id | None = None
    note: str | None = None


class CategoryIn(Strict):
    id: Id
    list_id: Id
    name_de: Name
    name_en: str | None = None
    icon: str = Field(max_length=50)
    color: str = Field(max_length=9)
    sort_order: int = 0


class StoreIn(Strict):
    id: Id
    list_id: Id
    name: Name
    monogram: str = Field(max_length=4)
    bg_color: str = Field(max_length=9)
    fg_color: str = Field("#ffffff", max_length=9)
    sort_order: int = 0


class OpBase(Strict):
    op_id: Id


class ListCreate(OpBase):
    type: Literal["list.create"]
    list: ListIn


class ListUpdate(OpBase):
    type: Literal["list.update"]
    list_id: Id
    fields: ListFields


class ListDelete(OpBase):
    type: Literal["list.delete"]
    list_id: Id


class ItemCreate(OpBase):
    type: Literal["item.create"]
    item: ItemIn


class ItemUpdate(OpBase):
    type: Literal["item.update"]
    item_id: Id
    fields: ItemFields


class ItemOverride(OpBase):
    type: Literal["item.override"]
    item_id: Id
    override: OverrideIn | None


class ItemCheck(OpBase):
    type: Literal["item.check"]
    item_id: Id


class ItemUncheck(OpBase):
    type: Literal["item.uncheck"]
    item_id: Id


class ItemReadd(OpBase):
    type: Literal["item.readd"]
    item_id: Id


class ItemDelete(OpBase):
    type: Literal["item.delete"]
    item_id: Id


class CategoryUpsert(OpBase):
    type: Literal["category.upsert"]
    category: CategoryIn


class CategoryDelete(OpBase):
    type: Literal["category.delete"]
    category_id: Id


class StoreUpsert(OpBase):
    type: Literal["store.upsert"]
    store: StoreIn


class StoreDelete(OpBase):
    type: Literal["store.delete"]
    store_id: Id


Op = Annotated[
    ListCreate
    | ListUpdate
    | ListDelete
    | ItemCreate
    | ItemUpdate
    | ItemOverride
    | ItemCheck
    | ItemUncheck
    | ItemReadd
    | ItemDelete
    | CategoryUpsert
    | CategoryDelete
    | StoreUpsert
    | StoreDelete,
    Field(discriminator="type"),
]


class OpsRequest(Strict):
    ops: list[Op] = Field(max_length=200)


class OpResult(BaseModel):
    op_id: str
    status: Literal["applied", "duplicate", "rejected"]
    error: str | None = None
    alias: dict[str, str] | None = None


class OpsResponse(BaseModel):
    results: list[OpResult]
    seq: int


class SyncResponse(BaseModel):
    seq: int
    lists: list[dict[str, Any]] = []
    members: list[dict[str, Any]] = []
    items: list[dict[str, Any]] = []
    categories: list[dict[str, Any]] = []
    stores: list[dict[str, Any]] = []
    images: list[dict[str, Any]] = []
    users: list[dict[str, Any]] = []
    name_memory: list[dict[str, Any]] = []
    removed_lists: list[str] = []
