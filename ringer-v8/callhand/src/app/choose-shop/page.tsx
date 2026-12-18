import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";

async function shops() {
  const db = await supabaseServer();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data, error } = await db.from("companies").select("id,name,slug").order("name");
  if (error) throw new Error("Unable to load shops");
  if (!data?.length) redirect("/onboarding");
  return data;
}

async function choose(fd: FormData) {
  "use server";
  const selected = (await shops()).find(shop => shop.id === fd.get("shop"));
  if (!selected) redirect("/choose-shop");
  (await cookies()).set("ringer-shop", selected.id, {
    path: "/", httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production",
  });
  redirect("/dashboard");
}

export default async function ChooseShop() {
  const available = await shops();
  return (
    <main style={{maxWidth: 480, margin: "12vh auto", padding: 24}}>
      <form action={choose} className="card stack">
        <h1>Choose a shop</h1>
        {available.map(shop => (
          <button className="btn" type="submit" name="shop" value={shop.id} key={shop.id}>
            {shop.name} · {shop.slug}
          </button>
        ))}
      </form>
    </main>
  );
}
