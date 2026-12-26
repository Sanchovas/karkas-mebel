# Комплектные фотографии КАРКАС 2.0

По уточнению владельца проекта, семь исходных комплектных изображений из `assets/` сгенерированы через Codex, а новое изображение для главной сгенерировано через ChatGPT. Ссылка на [Условия использования OpenAI для Европы](https://openai.com/policies/eu-terms-of-use/) приведена для сверки условий сервиса. Для нового исходника обложки `assets/share-preview-new.webp` сервис и способ генерации не указаны: файл передан владельцем проекта 26.12.2026, поэтому другие источники не предполагаются.

| Текущий файл | Использование | Самый ранний найденный след в репозитории |
| --- | --- | --- |
| [project-1.webp](assets/project-1.webp) | Встроенный шкаф в спальню | `assets/project-1.jpg` в `c41bab3` |
| [project-2.webp](assets/project-2.webp) | Шкаф в прихожую | `assets/project-2.jpg` в `c41bab3` |
| [project-3.webp](assets/project-3.webp) | Гардеробная со стеклом | `assets/project-3.jpg` в `c41bab3` |
| [project-4.webp](assets/project-4.webp) | Открытая гардеробная | `assets/project-4.jpg` в `c41bab3` |
| [project-5.webp](assets/project-5.webp) | ТВ-зона со стеллажом | `assets/project-5.jpg` в `c41bab3` |
| [project-6.webp](assets/project-6.webp) | Стеллаж для библиотеки | `assets/project-6.jpg` в `c41bab3` |
| [share-preview.webp](assets/share-preview.webp) | Прежняя обложка Open Graph (900 × 600), больше не используется | Добавлен как WebP в `e6c3ede`. Более ранний файл не установлен. |
| [share-preview-new.webp](assets/share-preview-new.webp) | Исходник новой обложки Open Graph; фактически JPEG 1200 × 630, несмотря на расширение `.webp` | Передан владельцем проекта 26.12.2026; сервис и способ создания не указаны, метаданные авторства отсутствуют. |
| [share-preview-2026.jpg](assets/share-preview-2026.jpg) | Обложка Open Graph (JPEG 1200 × 630, sRGB) | Подготовлена из `share-preview-new.webp` без изменения геометрии и обрезки: JPEG качества 92, 4:4:4, без EXIF/IPTC/XMP/ICC. |
| [hero-original.png](assets/hero-original.png) | Исходник Hero, 1817 × 866 | Сгенерирован через ChatGPT и предоставлен владельцем проекта. |
| [hero-desktop.webp](assets/hero-desktop.webp) и [hero-mobile.webp](assets/hero-mobile.webp) | Hero для ПК (1320 × 629) и телефона (720 × 734) | WebP из `hero-original.png`. Для телефона отдельно кадрирована правая часть снимка. |

Шесть JPEG размером 510 × 510 появились в `c41bab3`, а в `e6c3ede` их заменили одноимённые WebP с теми же сюжетами. В исходных JPEG, текущих WebP, новых ассетах Hero, исходнике и итоговом JPEG новой обложки не обнаружены EXIF, IPTC, XMP или ICC с данными об авторстве. Поиск по названию проекта и имени репозитория первоисточник не установил. [Каталог](src/data/catalog-seed.js), [главная](src/pages/HomePage.jsx), [Open Graph](index.html), [первый коммит с JPEG](https://github.com/Sanchovas/karkas-mebel/commit/c41bab3), [переход на WebP](https://github.com/Sanchovas/karkas-mebel/commit/e6c3ede)

Независимая проверка происхождения изображений и наличия прав третьих лиц не проводилась. Сведения о генерации основаны на заявлении владельца. [Условие проекта](PROJECT.md#L3)
