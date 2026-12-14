import { createServerFn } from "@tanstack/react-start";
import { searchSocialMentions } from "@/server/features/social-mentions/SocialMentionsService";
import { requireProjectContext } from "@/serverFunctions/middleware";
import { socialMentionsInputSchema } from "@/types/schemas/social-mentions";

export const getSocialMentions = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(socialMentionsInputSchema)
  .handler(({ data: { query, source, sort } }) =>
    searchSocialMentions({ query, source, sort }),
  );
