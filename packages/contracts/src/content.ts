import { oc } from "@orpc/contract";
import { z } from "zod";

const HelpAudience = z.enum(["customer", "seller"]);
const ArticleSlug = z.string().regex(/^[a-z0-9-]{1,60}$/);

export const HelpArticleSummary = z.object({
  slug: z.string(),
  title: z.string(),
  category: z.string(),
  /** First sentence of the article, plain text. */
  excerpt: z.string(),
});
export type HelpArticleSummary = z.infer<typeof HelpArticleSummary>;

export const contentContract = {
  /** Published policy and help pages (terms, privacy, returns …), Markdown body. */
  page: oc.input(z.object({ slug: z.string().regex(/^[a-z0-9-]{1,60}$/) }).strict()).output(
    z.object({
      slug: z.string(),
      title: z.string(),
      bodyMd: z.string(),
      version: z.number().int(),
      updatedAt: z.string(),
      /**
       * False while the page is still a draft that isn't in force (the Terms until the client's own text is
       * published from the admin panel, phase2plan.md 4.10). Pages show "Draft, not yet in force" then.
       */
      inForce: z.boolean().default(true),
    }),
  ),
  /** Published help articles for customers or sellers, grouped by category in the admin's order. */
  helpArticles: oc
    .input(z.object({ audience: HelpAudience.default("customer") }).strict())
    .output(z.array(z.object({ category: z.string(), articles: z.array(HelpArticleSummary) }))),
  helpArticle: oc
    .input(z.object({ audience: HelpAudience.default("customer"), slug: ArticleSlug }).strict())
    .output(
      z.object({
        slug: z.string(),
        title: z.string(),
        category: z.string(),
        bodyMd: z.string(),
        updatedAt: z.string(),
        /** Other articles in the same category. */
        related: z.array(HelpArticleSummary),
      }),
    ),
};
