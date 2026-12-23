import type { Component } from 'svelte';
import Apple from '@lucide/svelte/icons/apple';
import Baby from '@lucide/svelte/icons/baby';
import Beef from '@lucide/svelte/icons/beef';
import Beer from '@lucide/svelte/icons/beer';
import CakeSlice from '@lucide/svelte/icons/cake-slice';
import Candy from '@lucide/svelte/icons/candy';
import Carrot from '@lucide/svelte/icons/carrot';
import Cherry from '@lucide/svelte/icons/cherry';
import Coffee from '@lucide/svelte/icons/coffee';
import Cookie from '@lucide/svelte/icons/cookie';
import Croissant from '@lucide/svelte/icons/croissant';
import CupSoda from '@lucide/svelte/icons/cup-soda';
import Drumstick from '@lucide/svelte/icons/drumstick';
import EggFried from '@lucide/svelte/icons/egg-fried';
import Ellipsis from '@lucide/svelte/icons/ellipsis';
import Fish from '@lucide/svelte/icons/fish';
import Flame from '@lucide/svelte/icons/flame';
import Gift from '@lucide/svelte/icons/gift';
import Heart from '@lucide/svelte/icons/heart';
import House from '@lucide/svelte/icons/house';
import IceCreamCone from '@lucide/svelte/icons/ice-cream-cone';
import Leaf from '@lucide/svelte/icons/leaf';
import Milk from '@lucide/svelte/icons/milk';
import Package from '@lucide/svelte/icons/package';
import PawPrint from '@lucide/svelte/icons/paw-print';
import Pill from '@lucide/svelte/icons/pill';
import Pizza from '@lucide/svelte/icons/pizza';
import Salad from '@lucide/svelte/icons/salad';
import Sandwich from '@lucide/svelte/icons/sandwich';
import ShoppingBasket from '@lucide/svelte/icons/shopping-basket';
import Snowflake from '@lucide/svelte/icons/snowflake';
import Soup from '@lucide/svelte/icons/soup';
import SprayCan from '@lucide/svelte/icons/spray-can';
import Star from '@lucide/svelte/icons/star';
import Tag from '@lucide/svelte/icons/tag';
import Wheat from '@lucide/svelte/icons/wheat';
import Wine from '@lucide/svelte/icons/wine';

/** Category icons by Lucide name (the names stored in the database). */
export const ICONS: Record<string, Component> = {
	apple: Apple,
	baby: Baby,
	beef: Beef,
	beer: Beer,
	'cake-slice': CakeSlice,
	candy: Candy,
	carrot: Carrot,
	cherry: Cherry,
	coffee: Coffee,
	cookie: Cookie,
	croissant: Croissant,
	'cup-soda': CupSoda,
	drumstick: Drumstick,
	'egg-fried': EggFried,
	ellipsis: Ellipsis,
	fish: Fish,
	flame: Flame,
	gift: Gift,
	heart: Heart,
	house: House,
	'ice-cream-cone': IceCreamCone,
	leaf: Leaf,
	milk: Milk,
	package: Package,
	'paw-print': PawPrint,
	pill: Pill,
	pizza: Pizza,
	salad: Salad,
	sandwich: Sandwich,
	'shopping-basket': ShoppingBasket,
	snowflake: Snowflake,
	soup: Soup,
	'spray-can': SprayCan,
	star: Star,
	tag: Tag,
	wheat: Wheat,
	wine: Wine
};

export const iconFor = (name: string | null | undefined): Component =>
	ICONS[name ?? ''] ?? Ellipsis;

/** Icons offered when creating a custom category. */
export const ICON_CHOICES = [
	'apple',
	'carrot',
	'cherry',
	'salad',
	'leaf',
	'croissant',
	'sandwich',
	'pizza',
	'milk',
	'egg-fried',
	'beef',
	'drumstick',
	'fish',
	'soup',
	'wheat',
	'cookie',
	'cake-slice',
	'candy',
	'ice-cream-cone',
	'snowflake',
	'cup-soda',
	'coffee',
	'beer',
	'wine',
	'flame',
	'spray-can',
	'house',
	'baby',
	'paw-print',
	'pill',
	'gift',
	'package',
	'shopping-basket',
	'star',
	'heart',
	'tag'
];

/** Colors for custom categories; each keeps 3:1 contrast against a white icon. */
export const COLOR_CHOICES = [
	'#2e7d32',
	'#6a7f1d',
	'#b8860b',
	'#d84315',
	'#c2185b',
	'#8e24aa',
	'#5e35b1',
	'#1976d2',
	'#00838f',
	'#00796b',
	'#6d4c41',
	'#546e7a'
];
