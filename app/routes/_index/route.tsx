import type { LoaderFunctionArgs } from "react-router";
import { redirect, Form, useLoaderData } from "react-router";

import { login } from "../../shopify.server";

import styles from "./styles.module.css";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  return { showForm: Boolean(login) };
};

export default function App() {
  const { showForm } = useLoaderData<typeof loader>();

  return (
    <div className={styles.index}>
      <div className={styles.content}>
        <h1 className={styles.heading}>Hide COD by Cart Total</h1>
        <p className={styles.text}>
          Automatically hide Cash on Delivery at checkout when the cart total is
          above a limit you set.
        </p>
        {showForm && (
          <Form className={styles.form} method="post" action="/auth/login">
            <label className={styles.label}>
              <span>Shop domain</span>
              <input className={styles.input} type="text" name="shop" />
              <span>e.g: my-shop-domain.myshopify.com</span>
            </label>
            <button className={styles.button} type="submit">
              Log in
            </button>
          </Form>
        )}
        <ul className={styles.list}>
          <li>
            <strong>Cart-total threshold</strong>. Cash on Delivery is hidden at
            checkout whenever the cart total is above the limit you set.
          </li>
          <li>
            <strong>One field to configure</strong>. Set and change your
            threshold from the app. No theme edits, no code.
          </li>
          <li>
            <strong>Native to checkout</strong>. The rule runs inside Shopify
            checkout, and you can turn it on or off anytime.
          </li>
        </ul>
      </div>
    </div>
  );
}
