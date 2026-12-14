import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useProjectMarket } from "@/client/features/projects/useProjectMarket";
import { TrendsPage } from "@/client/features/trends/TrendsPage";
import { trendsSearchSchema } from "@/types/schemas/trends";

export const Route = createFileRoute("/_project/p/$projectId/trends")({
  validateSearch: trendsSearchSchema,
  component: TrendsRoute,
});

function TrendsRoute() {
  const { projectId } = Route.useParams();
  const { loc } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const market = useProjectMarket(projectId);
  const locationCode = loc ?? market?.locationCode;
  if (locationCode === undefined) return null;
  return (
    <TrendsPage
      projectId={projectId}
      locationCode={locationCode}
      onLocationChange={(next) => void navigate({ search: { loc: next } })}
    />
  );
}
