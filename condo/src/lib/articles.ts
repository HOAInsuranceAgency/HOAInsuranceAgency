import { AGENCY } from "../../../shared/agency";
import { ARTICLES, type Article } from "../data/blog";

const publicationDate = new Intl.DateTimeFormat("en-US", {
  month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York",
});

function articleCard(article: Article) {
  const { slug, title, description, topic, tags, publishedAt } = article;
  return {
    ...article,
    url: `${AGENCY.site}/blog/${slug}/`,
    image: `/images/blog/${slug}/cover.jpg`,
    date: publicationDate.format(new Date(publishedAt)),
    searchText: [title, description, topic, ...tags].join(" ").toLowerCase(),
  };
}

export function publishedArticles(now = Date.now()) {
  return ARTICLES.filter(({ publishedAt }) => Date.parse(publishedAt) <= now).map(articleCard);
}
