from arq import cron
from arq.connections import RedisSettings

from app.jobs.cache import bust_rate_limit_cache, refresh_model_configs, refresh_rate_limit_cache
from app.jobs.deliver_webhook import deliver_webhook
from app.jobs.run_comparison import run_comparison
from app.jobs.score_outputs import score_outputs
from app.jobs.send_notification import send_notification
from app.config import get_settings


class WorkerSettings:
    functions = [
        run_comparison,
        score_outputs,
        deliver_webhook,
        bust_rate_limit_cache,
        refresh_rate_limit_cache,
    ]
    cron_jobs = [
        cron(refresh_model_configs, hour={0, 6, 12, 18}),  # 4x daily
        cron(send_notification, minute=set(range(60)), second=0),
    ]
    redis_settings = RedisSettings.from_dsn(get_settings().REDIS_URL)
    max_jobs = 10
    job_timeout = 300
