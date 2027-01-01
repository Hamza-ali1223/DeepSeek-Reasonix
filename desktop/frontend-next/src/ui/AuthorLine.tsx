import { t } from "../i18n";
import type { AgentPort } from "../port/port";
import { COMMUNITY } from "./communityLinks";

export function AuthorLine({ port }: { port: Pick<AgentPort, "openExternal"> }) {
  const profile = (login: string, url: string) => (
    <a href={url} data-action="community.profile" data-target={login} onClick={(e) => { e.preventDefault(); void port.openExternal(url).catch(() => {}); }}>{login}</a>
  );
  return (
    <div className="comm-author">
      <span className="comm-k">{t("app.maintainer")}</span>
      {profile(COMMUNITY.maintainer, COMMUNITY.maintainerUrl)}
      <span className="comm-k">{t("app.original_author")}</span>
      {profile(COMMUNITY.author, COMMUNITY.authorUrl)}
    </div>
  );
}
