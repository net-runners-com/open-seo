import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { SocialMentionsPage } from "@/client/features/social-mentions/SocialMentionsPage";
import { socialMentionsSearchSchema } from "@/types/schemas/social-mentions";

export const Route = createFileRoute("/_project/p/$projectId/social-mentions")({
  validateSearch: socialMentionsSearchSchema,
  component: SocialMentionsRoute,
});

function SocialMentionsRoute() {
  const { projectId } = Route.useParams();
  const { q = "", sort = "popular" } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <SocialMentionsPage
      key={q}
      projectId={projectId}
      query={q}
      sort={sort}
      onSearch={(query) =>
        void navigate({ search: (prev) => ({ ...prev, q: query }) })
      }
      onSortChange={(next) =>
        void navigate({ search: (prev) => ({ ...prev, sort: next }) })
      }
    />
  );
}
