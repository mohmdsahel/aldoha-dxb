<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- Keep shared scroll animation behavior in the site layout's ScrollAnimations module so content pages share accessible, reduced-motion-aware reveals.
- Keep adapted React Bits animation components in a dedicated components/react-bits directory, retaining source attribution for maintainability.
- Use CDN asset pointers for uploaded site media, with a separate real image in public for the favicon so browser tabs work reliably.
