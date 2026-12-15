import { FavouritesList } from "@/components/FavouriteButton";
import { SiteHeader } from "@/components/SiteHeader";

export const metadata = { title: "Football favourites | Live Sports", description: "Your saved football teams and players on this device.", robots: { index: false, follow: true } };
export default function FavouritesPage() { return <main><SiteHeader /><section className="content pageTop"><p className="eyebrow">YOUR FOOTBALL</p><h1 className="pageTitle">Favourites</h1><p className="muted">Saved locally on this device—no account or personal data required.</p><FavouritesList /></section></main>; }
