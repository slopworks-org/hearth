import {
  IconApple,
  IconArchive,
  IconBasket,
  IconBath,
  IconBed,
  IconBike,
  IconBook,
  IconBox,
  IconBread,
  IconBulb,
  IconCalendar,
  IconCamera,
  IconCar,
  IconChecklist,
  IconClock,
  IconCoffee,
  IconDeviceLaptop,
  IconDroplet,
  IconFirstAidKit,
  IconFlame,
  IconFlower,
  IconFolder,
  IconFridge,
  IconHanger,
  IconHeart,
  IconHome,
  IconKey,
  IconList,
  IconLock,
  IconMapPin,
  IconMusic,
  IconNotes,
  IconPaw,
  IconPill,
  IconPlant,
  IconPlug,
  IconReceipt,
  IconShirt,
  IconShoppingCart,
  IconSnowflake,
  IconSofa,
  IconStar,
  IconSun,
  IconTag,
  IconTool,
  IconUmbrella,
  IconWallet,
  IconWashMachine,
  type Icon as TablerIcon,
} from "@tabler/icons-react";
import { Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import { inputClass } from "./ui";

interface CollectionIconEntry {
  id: string;
  label: string;
  keywords: string;
  Icon: TablerIcon;
}

const COLLECTION_ICONS: CollectionIconEntry[] = [
  {
    id: "list",
    label: "Список",
    keywords: "list menu items список меню записи",
    Icon: IconList,
  },
  {
    id: "fridge",
    label: "Холодильник",
    keywords: "fridge refrigerator food groceries холодильник еда продукты",
    Icon: IconFridge,
  },
  {
    id: "apple",
    label: "Фрукты",
    keywords: "apple fruit food groceries яблоко фрукты еда продукты",
    Icon: IconApple,
  },
  {
    id: "bread",
    label: "Хлеб",
    keywords: "bread bakery food хлеб выпечка булочная еда",
    Icon: IconBread,
  },
  {
    id: "coffee",
    label: "Кофе и чай",
    keywords: "coffee tea drink mug кофе чай напитки кружка",
    Icon: IconCoffee,
  },
  {
    id: "pill",
    label: "Лекарства",
    keywords:
      "pill medicine pharmacy health таблетки лекарства аптека здоровье",
    Icon: IconPill,
  },
  {
    id: "first-aid-kit",
    label: "Аптечка",
    keywords:
      "first aid kit medical health pharmacy аптечка медицина лекарства здоровье",
    Icon: IconFirstAidKit,
  },
  {
    id: "wash-machine",
    label: "Стирка",
    keywords:
      "wash machine laundry cleaning стирка стиральная машина бельё уборка",
    Icon: IconWashMachine,
  },
  {
    id: "shirt",
    label: "Одежда",
    keywords: "shirt clothes wardrobe одежда гардероб футболка рубашка вещи",
    Icon: IconShirt,
  },
  {
    id: "hanger",
    label: "Гардероб",
    keywords: "hanger closet wardrobe clothes вешалка шкаф гардероб одежда",
    Icon: IconHanger,
  },
  {
    id: "shopping-cart",
    label: "Покупки",
    keywords: "shopping cart store buy покупки тележка магазин",
    Icon: IconShoppingCart,
  },
  {
    id: "basket",
    label: "Корзина",
    keywords: "basket market groceries корзина продукты покупки рынок",
    Icon: IconBasket,
  },
  {
    id: "home",
    label: "Дом",
    keywords: "home house apartment дом квартира жильё быт",
    Icon: IconHome,
  },
  {
    id: "bed",
    label: "Спальня",
    keywords: "bed bedroom sleep linen кровать спальня сон постельное",
    Icon: IconBed,
  },
  {
    id: "bath",
    label: "Ванная",
    keywords: "bath bathroom shower hygiene ванная душ гигиена косметика",
    Icon: IconBath,
  },
  {
    id: "sofa",
    label: "Мебель",
    keywords: "sofa couch furniture living room диван мебель гостиная",
    Icon: IconSofa,
  },
  {
    id: "plant",
    label: "Растения",
    keywords: "plant indoor herb pot растение растения цветок горшок полив",
    Icon: IconPlant,
  },
  {
    id: "flower",
    label: "Цветы",
    keywords: "flower garden bouquet цветок цветы сад букет",
    Icon: IconFlower,
  },
  {
    id: "paw",
    label: "Питомец",
    keywords: "paw pet cat dog animal питомец кот кошка собака животные корм",
    Icon: IconPaw,
  },
  {
    id: "car",
    label: "Авто",
    keywords: "car auto vehicle garage авто автомобиль машина гараж транспорт",
    Icon: IconCar,
  },
  {
    id: "bike",
    label: "Велосипед",
    keywords: "bike bicycle cycling велосипед велик транспорт",
    Icon: IconBike,
  },
  {
    id: "tool",
    label: "Инструменты",
    keywords: "tool repair wrench hardware инструмент инструменты ремонт",
    Icon: IconTool,
  },
  {
    id: "bulb",
    label: "Освещение",
    keywords: "bulb light lamp idea electrical лампа лампочка свет идея",
    Icon: IconBulb,
  },
  {
    id: "plug",
    label: "Электрика",
    keywords: "plug power cable charger electrical розетка провод зарядка",
    Icon: IconPlug,
  },
  {
    id: "device-laptop",
    label: "Техника",
    keywords:
      "laptop computer device tech electronics техника ноутбук компьютер электроника",
    Icon: IconDeviceLaptop,
  },
  {
    id: "book",
    label: "Книги",
    keywords: "book reading library study книга книги чтение библиотека учёба",
    Icon: IconBook,
  },
  {
    id: "music",
    label: "Музыка",
    keywords: "music audio vinyl playlist музыка аудио пластинки звук",
    Icon: IconMusic,
  },
  {
    id: "camera",
    label: "Фото",
    keywords: "camera photo lens камера фото фотоаппарат съёмка",
    Icon: IconCamera,
  },
  {
    id: "box",
    label: "Хранение",
    keywords: "box package storage inventory коробка хранение склад вещи",
    Icon: IconBox,
  },
  {
    id: "archive",
    label: "Архив",
    keywords: "archive storage documents архив хранение документы",
    Icon: IconArchive,
  },
  {
    id: "folder",
    label: "Документы",
    keywords: "folder files documents папка файлы документы бумаги",
    Icon: IconFolder,
  },
  {
    id: "checklist",
    label: "Задачи",
    keywords: "checklist tasks todo done чек-лист задачи дела",
    Icon: IconChecklist,
  },
  {
    id: "calendar",
    label: "Календарь",
    keywords: "calendar date schedule event календарь даты расписание сроки",
    Icon: IconCalendar,
  },
  {
    id: "clock",
    label: "Напоминания",
    keywords: "clock time reminder schedule часы время напоминания график",
    Icon: IconClock,
  },
  {
    id: "key",
    label: "Ключи",
    keywords: "key access door security ключи ключ дверь доступ",
    Icon: IconKey,
  },
  {
    id: "lock",
    label: "Доступ",
    keywords: "lock password security safe замок пароль безопасность сейф",
    Icon: IconLock,
  },
  {
    id: "wallet",
    label: "Финансы",
    keywords: "wallet money finance budget кошелёк деньги финансы бюджет",
    Icon: IconWallet,
  },
  {
    id: "receipt",
    label: "Чеки",
    keywords: "receipt bill expense invoice чек чеки счета расходы гарантия",
    Icon: IconReceipt,
  },
  {
    id: "tag",
    label: "Ярлыки",
    keywords: "tag label price category ярлык тег метка цена категория",
    Icon: IconTag,
  },
  {
    id: "star",
    label: "Избранное",
    keywords: "star favorite important избранное важное звезда",
    Icon: IconStar,
  },
  {
    id: "heart",
    label: "Любимое",
    keywords: "heart love health wish любимое сердце желания здоровье",
    Icon: IconHeart,
  },
  {
    id: "flame",
    label: "Срочно",
    keywords: "flame fire hot urgent gas срочно огонь газ горячее",
    Icon: IconFlame,
  },
  {
    id: "droplet",
    label: "Вода",
    keywords: "droplet water liquid filter вода жидкость полив фильтр",
    Icon: IconDroplet,
  },
  {
    id: "snowflake",
    label: "Заморозка",
    keywords: "snowflake freeze cold freezer winter заморозка холод морозилка",
    Icon: IconSnowflake,
  },
  {
    id: "sun",
    label: "Лето",
    keywords: "sun weather summer sunny солнце лето погода дача",
    Icon: IconSun,
  },
  {
    id: "umbrella",
    label: "Сезон",
    keywords: "umbrella rain season weather зонт дождь сезон погода",
    Icon: IconUmbrella,
  },
  {
    id: "map-pin",
    label: "Места",
    keywords: "map pin location place address места адрес локация карта",
    Icon: IconMapPin,
  },
  {
    id: "notes",
    label: "Заметки",
    keywords: "notes memo text write заметки записи текст блокнот",
    Icon: IconNotes,
  },
];

const ICON_BY_ID = new Map<string, TablerIcon>(
  COLLECTION_ICONS.map((entry) => [entry.id, entry.Icon]),
);

function normalizeIconKey(raw?: string | null): string {
  const trimmed = raw?.trim();
  if (!trimmed) return "list";
  const withoutPrefix = trimmed.replace(/^Icon(?=[A-Z0-9])/, "");
  return withoutPrefix
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[\s_]+/g, "-")
    .toLowerCase();
}

interface CollectionIconProps {
  name?: string | null | undefined;
  size?: number | undefined;
  className?: string | undefined;
}

export function CollectionIcon({
  name,
  size = 16,
  className = "shrink-0",
}: CollectionIconProps) {
  const IconComponent = ICON_BY_ID.get(normalizeIconKey(name)) ?? IconList;
  return (
    <IconComponent
      size={size}
      stroke={1.75}
      className={className}
      aria-hidden="true"
    />
  );
}

interface IconPickerProps {
  value: string;
  onChange: (iconId: string) => void;
  ariaLabelledBy?: string | undefined;
}

export function IconPicker({
  value,
  onChange,
  ariaLabelledBy,
}: IconPickerProps) {
  const [query, setQuery] = useState("");
  const normalizedSelected = normalizeIconKey(value);

  const filteredIcons = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return COLLECTION_ICONS;
    return COLLECTION_ICONS.filter(
      (entry) =>
        entry.id.includes(q) ||
        entry.label.toLowerCase().includes(q) ||
        entry.keywords.toLowerCase().includes(q),
    );
  }, [query]);

  return (
    <div
      className="space-y-2"
      role="group"
      aria-labelledby={ariaLabelledBy}
      aria-label={ariaLabelledBy ? undefined : "Иконка"}
    >
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
          aria-hidden="true"
        />
        <input
          type="search"
          aria-label="Поиск иконки"
          placeholder="Поиск иконки"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className={`${inputClass} pl-9 ${query ? "pr-9" : ""}`}
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery("")}
            aria-label="Очистить поиск"
            className="absolute right-1.5 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-1"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {filteredIcons.length === 0 ? (
        <p className="rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] px-3 py-6 text-center text-[13px] text-[var(--ink-muted)]">
          Ничего не найдено
        </p>
      ) : (
        <div className="grid max-h-44 grid-cols-6 place-items-center gap-1 overflow-y-auto rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] p-1.5 sm:grid-cols-8">
          {filteredIcons.map(({ id, label, Icon }) => {
            const isSelected = id === normalizedSelected;
            return (
              <button
                key={id}
                type="button"
                title={label}
                aria-label={label}
                aria-pressed={isSelected}
                onClick={() => onChange(id)}
                className={`inline-flex h-9 w-9 items-center justify-center rounded-md transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] ${
                  isSelected
                    ? "bg-[var(--primary-bg)] text-[var(--primary-ink)]"
                    : "text-[var(--ink-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink)]"
                }`}
              >
                <Icon size={18} stroke={1.75} aria-hidden="true" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
