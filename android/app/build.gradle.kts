plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}
android {
    namespace = "org.tbend.tidemail"
    testBuildType = "release"
    compileSdk = 35
    defaultConfig {
        applicationId = "org.tbend.tidemail"
        minSdk = 29
        targetSdk = 34
        versionCode = 21
        versionName = "1.19"
        testInstrumentationRunner = if (project.hasProperty("shareTest")) "org.tbend.tidemail.ShareTest"
            else "org.tbend.tidemail.HoldTest"
    }
    sourceSets.getByName("main").assets.srcDir("../../ui")
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    packaging { resources.pickFirsts += listOf("META-INF/LICENSE.md","META-INF/NOTICE.md") }
    kotlinOptions { jvmTarget = "17" }
    buildTypes.getByName("release") { signingConfig = signingConfigs.getByName("debug") }
}

dependencies {
    implementation("com.google.android.gms:play-services-auth:22.0.0")
    implementation("com.sun.mail:android-mail:1.6.7")
    implementation("com.sun.mail:android-activation:1.6.7")
    implementation("org.jsoup:jsoup:1.21.2")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
