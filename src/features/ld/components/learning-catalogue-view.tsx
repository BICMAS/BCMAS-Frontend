"use client";

import { useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { useHydratedUser } from "@/features/talent/use-hydrated-user";
import { catalogue, type CatalogueItem } from "@/features/workforce/mock-workforce";

type Category = CatalogueItem["category"];

const CATEGORY_LABELS: Record<Category, string> = {
  internal: "Internal Learning Resources",
  practice: "Workplace Learning",
  coaching: "AI Coaching",
  elearning: "E-Learning Courses",
  workshop: "Workshop & Classroom Training",
};

const CATEGORY_ORDER: Category[] = ["internal", "practice", "coaching", "elearning", "workshop"];

/** Skill name from a resource tag such as "AI Governance (L4)". */
function skillName(tag: string): string {
  return tag.replace(/\s*\(L[\d\-–]+\)\s*$/, "").trim();
}

const ADMIN_PORTALS = new Set(["organisation_admin", "hr_ld_admin"]);

/** A resource card. `skills` feed "Skills by category"; `action` is the card's button. */
export type LibraryItem = {
  id: string;
  title: string;
  description: string;
  provider: string;
  category: string;
  tags: string[];
  skills: string[];
  meta: string;
  href?: string | null;
  action: { label: string; disabled?: boolean; onClick: () => void } | null;
};

export function LearningCatalogueView() {
  const user = useHydratedUser();
  // Admins can reassign a resource's category; everyone else browses.
  const canEdit = Boolean(user && ADMIN_PORTALS.has(user.portal));
  const [categories, setCategories] = useState<Record<string, Category>>(() =>
    Object.fromEntries(catalogue.map((item) => [item.id, item.category])),
  );
  const items: LibraryItem[] = catalogue.map((item) => ({
    id: item.id,
    title: item.title,
    description: item.description,
    provider: item.provider,
    category: categories[item.id]!,
    tags: item.tags,
    skills: item.tags.map(skillName),
    meta: item.meta,
    action: {
      label: item.action,
      onClick: () =>
        toast.success(`${item.action}ed`, {
          description: `${item.title} is linked to the active growth plan.`,
        }),
    },
  }));

  return (
    <LearningCatalogueScreen
      categories={CATEGORY_ORDER.map((id) => ({ id, label: CATEGORY_LABELS[id] }))}
      items={items}
      canEdit={canEdit}
      onCategoryChange={(item, next) => {
        setCategories((prev) => ({ ...prev, [item.id]: next as Category }));
        toast.success(`${item.title} moved to ${CATEGORY_LABELS[next as Category]}`);
      }}
      onRegister={() => toast.message("Asset registration is a mock in this build.")}
    />
  );
}

export function LearningCatalogueScreen({
  categories: categoryList,
  items: allItems,
  canEdit,
  onCategoryChange,
  onRegister,
  children,
}: {
  categories: { id: string; label: string }[];
  items: LibraryItem[];
  canEdit: boolean;
  onCategoryChange: (item: LibraryItem, category: string) => void;
  /** Without it there is no Register Asset button. */
  onRegister?: () => void;
  /** Dialogs the live page opens. */
  children?: ReactNode;
}) {
  const [filter, setFilter] = useState<string>("all");
  const CATEGORY_ORDER = categoryList.map((c) => c.id);
  const CATEGORY_LABELS: Record<string, string> = Object.fromEntries(categoryList.map((c) => [c.id, c.label]));
  const filters = [{ id: "all", label: "All Resources" }, ...categoryList];
  const categories: Record<string, string> = Object.fromEntries(allItems.map((item) => [item.id, item.category]));

  const items = useMemo(
    () => allItems.filter((item) => filter === "all" || item.category === filter),
    [filter, allItems],
  );

  /** Skills covered by each category (from the resources currently allocated to it). */
  const skillsByCategory = useMemo(() => {
    const map = new Map<string, Set<string>>(categoryList.map((c) => [c.id, new Set<string>()]));
    for (const item of allItems) {
      for (const skill of item.skills) map.get(item.category)?.add(skill);
    }
    return map;
  }, [allItems, categoryList]);

  const shownCategories = filter === "all" ? CATEGORY_ORDER : [filter];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        title="Learning and Development Library"
        description="Explore learning resources and development interventions designed to address identified employee skill gaps and strengthen workforce capabilities."
        actions={
          onRegister ? (
            <Button type="button" variant="secondary" onClick={onRegister}>
              Register Asset
            </Button>
          ) : undefined
        }
      />
      <div className="flex gap-4 overflow-x-auto border-b border-border-slate" role="tablist" aria-label="Resource categories">
        {filters.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={filter === item.id}
            className={
              filter === item.id
                ? "border-b-2 border-green-lime pb-2 text-xs font-bold whitespace-nowrap text-navy"
                : "pb-2 text-xs font-bold whitespace-nowrap text-slate-400 hover:text-navy"
            }
            onClick={() => setFilter(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <section aria-labelledby="skills-by-category" className="rounded-2xl border border-border-slate bg-white p-5">
        <h2 id="skills-by-category" className="text-sm font-bold text-navy">
          Skills by category
        </h2>
        <dl className="mt-3 space-y-2">
          {shownCategories.map((category) => {
            const skills = [...skillsByCategory.get(category)!].sort();
            return (
              <div key={category} className="grid gap-1 sm:grid-cols-[220px_1fr] sm:gap-4">
                <dt className="text-xs font-bold text-slate-500">{CATEGORY_LABELS[category]}</dt>
                <dd className="flex flex-wrap gap-1.5">
                  {skills.length ? (
                    skills.map((skill) => (
                      <span
                        key={skill}
                        className="rounded border border-border-slate bg-slate-50 px-2 py-0.5 text-[10px] font-bold text-navy"
                      >
                        {skill}
                      </span>
                    ))
                  ) : (
                    <span className="text-xs text-slate-400">No resources allocated yet</span>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      </section>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {items.map((item) => (
          <article key={item.id} className="flex flex-col rounded-2xl border border-border-slate bg-white p-5 shadow-sm">
            <p className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">
              {CATEGORY_LABELS[categories[item.id]!]} · {item.provider}
            </p>
            <h2 className="mt-2 text-lg font-bold text-navy">
              {item.href ? (
                <a href={item.href} target="_blank" rel="noreferrer" className="hover:underline">
                  {item.title}
                </a>
              ) : (
                item.title
              )}
            </h2>
            <p className="mt-2 flex-1 text-sm text-slate-500">{item.description}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              {item.tags.map((tag) => (
                <span key={tag} className="rounded border border-border-slate bg-slate-50 px-2 py-0.5 text-[9px] font-bold text-navy">
                  {tag}
                </span>
              ))}
            </div>
            {canEdit ? (
              <div className="mt-4">
                <label
                  htmlFor={`category-${item.id}`}
                  className="mb-1 block text-[10px] font-bold tracking-widest text-slate-400 uppercase"
                >
                  Category
                </label>
                <select
                  id={`category-${item.id}`}
                  className="h-9 w-full rounded-lg border border-border-slate bg-white px-2 text-xs font-bold text-navy outline-none focus-visible:ring-2 focus-visible:ring-navy"
                  value={categories[item.id]}
                  onChange={(e) => onCategoryChange(item, e.target.value)}
                >
                  {CATEGORY_ORDER.map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_LABELS[c]}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
            <div className="mt-4 flex items-center justify-between">
              <span className="text-[10px] font-bold text-navy">{item.meta}</span>
              {item.action ? (
                <Button type="button" variant="ghost" disabled={item.action.disabled} onClick={item.action.onClick}>
                  {item.action.label}
                </Button>
              ) : null}
            </div>
          </article>
        ))}
        {items.length === 0 ? (
          <p className="col-span-full rounded-2xl border border-dashed border-border-slate p-8 text-center text-sm text-slate-500">
            No resources in this category yet.
          </p>
        ) : null}
      </div>
      {children}
    </div>
  );
}
