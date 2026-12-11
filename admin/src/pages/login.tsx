import { useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import brandIconUrl from "@/assets/favicon.svg";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ErrorNotice } from "@/components/common";
import { api, errorMessage, setToken } from "@/lib/api";
import type { AuthResult, User } from "@/lib/types";
export function Login({ onLogin }: { onLogin: (user: User) => void }) {
  const [id, setId] = useState(""),
    [password, setPassword] = useState(""),
    [showPassword, setShowPassword] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await api.post<AuthResult>("/auth/login", {
        student_id: id,
        password,
      });
      if (result.user.role === "student") {
        setError("此入口供教师和管理员使用。学生请从小镇入口登录。");
        return;
      }
      setToken(result.access_token);
      setPassword("");
      setShowPassword(false);
      onLogin(result.user);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="login">
      <div className="login-intro">
        <div className="brand">
          <img
            src={brandIconUrl}
            alt=""
            className="login-brand-icon"
            width={32}
            height={32}
            aria-hidden="true"
          />
          <span>Python游戏化教学智能体</span>
        </div>
        <h1>
          把课程，
          <br />
          变成探索的旅程。
        </h1>
        <small>教师教学工作台</small>
      </div>
      <div className="login-form">
        <form onSubmit={submit}>
          <h2>登录工作台</h2>
          <p className="text-muted-foreground mb-8">
            使用教师或管理员账号登录。
          </p>
          <ErrorNotice message={error} />
          <div className="field">
            <Label htmlFor="login-id">工号</Label>
            <Input
              id="login-id"
              autoComplete="username"
              inputMode="numeric"
              pattern="[0-9]{1,32}"
              required
              value={id}
              onChange={(e) => setId(e.target.value)}
            />
          </div>
          <div className="field">
            <Label htmlFor="login-password">密码</Label>
            <div className="relative">
              <Input
                id="login-password"
                autoComplete="current-password"
                type={showPassword ? "text" : "password"}
                className="pr-9"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="absolute top-1/2 right-1.5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                aria-label={showPassword ? "隐藏密码" : "显示密码"}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((prev) => !prev)}
              >
                {showPassword ? (
                  <EyeOff className="size-4" aria-hidden="true" />
                ) : (
                  <Eye className="size-4" aria-hidden="true" />
                )}
              </Button>
            </div>
            <p className="hint mt-1.5">忘记密码请联系管理员重置</p>
          </div>
          <Button
            type="submit"
            className="login-submit w-full mt-3"
            size="lg"
            disabled={busy}
          >
            {busy ? "正在登录…" : "进入工作台"}
            <ArrowRight size={16} aria-hidden="true" />
          </Button>
          <a
            className="text-sm text-muted-foreground mt-6 block text-center underline-offset-4 hover:underline"
            href="/"
          >
            返回学生入口
          </a>
        </form>
      </div>
    </main>
  );
}
